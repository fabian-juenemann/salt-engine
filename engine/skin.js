// Skin light for WebGLRenderer: blood-tinted scattering across the terminator plus a thin-edge glow in backlight.
// Both terms use the light colour after Three applied its shadow, so a face in shade stays in shade. In the hook
// (hookSkin) they also carry Salt's sun visibility when the VisBuffer or the sun-shadow bind sits inside the wrapper
// (SALT_VIS, SALT_SUN_BOUND defined earlier in the shader); sitting outside, those already dim the incoming light.
// The light's own diffuse never goes below zero: the wrap borrows from the front lobe at most what that lobe has.
import {BufferAttribute,REVISION,ShaderChunk,ShaderLib,Vector3} from 'three';
import {hookMaterial} from './material-hooks.js';

const field='saltSkin',installed=new WeakSet();
function unit(value){
  if(!Number.isFinite(value)||value<0||value>1)throw RangeError('Expected a value in [0,1]');
  return value
}
function valid(a,count){
  return a?.array instanceof Uint8Array&&a.itemSize===4&&a.normalized&&a.count===count&&!a.isInterleavedBufferAttribute
}

// Geometry owns one shared four-byte attribute. Update it in place so the
// renderer can release the same GPU buffer with the rest of the geometry.
export function setSkinMask(geometry,mask){
  const pos=geometry.getAttribute('position'),prior=geometry.getAttribute(field);
  if(!pos||prior&&!valid(prior,pos.count))throw TypeError('Expected positions and a free or normalized saltSkin attribute');
  const bytes=new Uint8Array(pos.count*4);
  if(typeof mask==='function'){
    const p=new Vector3();
    for(let i=0;i<pos.count;i++){
      const v=mask(p.fromBufferAttribute(pos,i),i);
      const scalar=typeof v==='number';
      if(!scalar&&v?.length!==4)throw TypeError('Expected coverage or four mask channels');
      bytes[4*i]=Math.round(unit(scalar?v:v[0])*255);
      bytes[4*i+1]=Math.round(unit(scalar ? .35:v[1])*255);
      bytes[4*i+2]=Math.round(unit(scalar ? .8:v[2])*255);
      bytes[4*i+3]=Math.round(unit(scalar ? .75:v[3])*255)
    }
  }else{
    if(!(mask instanceof Uint8Array)||mask.length!==bytes.length)throw TypeError('Expected four bytes per vertex');
    bytes.set(mask)
  }
  if(prior){prior.array.set(bytes);prior.needsUpdate=true;return prior}
  const attribute=new BufferAttribute(bytes,4,true);
  geometry.setAttribute(field,attribute);
  return attribute
}

const common='#include <common>',begin='#include <begin_vertex>';
const pars='#include <lights_physical_pars_fragment>',surface='#include <lights_physical_fragment>';
const direct='reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );';
function once(source,anchor){
  return typeof source==='string'&&source.includes(anchor)&&source.indexOf(anchor)===source.lastIndexOf(anchor)
}
function supported({vertexShader:v,fragmentShader:f}){
  const p=ShaderChunk.lights_physical_pars_fragment,m=ShaderChunk.lights_physical_fragment;
  return REVISION==='187'&&once(v,common)&&once(v,begin)&&once(f,pars)&&once(f,surface)
    &&once(p,direct)&&once(p,'void RE_Direct_Physical(')&&once(m,'material.specularColor = vec3( 0.04 );')
    &&once(m,'float geometryRoughness =')&&once(m,'material.metalness = metalnessFactor;')
    &&!v.includes(field)&&!f.includes('vSaltSkin')
}

// Smooth the cosine cutoff over [-width,width]. Subtract the same area
// from the front lobe. Attenuation, shadows, albedo and Fresnel stay in Three.
const scatterOf=field=>scatter.replaceAll('vSaltSkin',field);
const dielectricOf=field=>dielectric.replaceAll('vSaltSkin',field);
const scatter=`
  float saltNL = dot( geometryNormal, directLight.direction );
  float saltWidth = 0.22 + 0.26 * vSaltSkin.g;
  float saltEdge = max( saltWidth - abs( saltNL ), 0.0 );
  float saltWrap = 0.25 * saltEdge * saltEdge / saltWidth - saltWidth * saltWidth * dotNL / 3.0;
  float saltGain = saltSkinAmount * vSaltSkin.r * vSaltSkin.b * ( 1.0 - material.metalness );
  irradiance += directLight.color * vec3( 1.0, 0.40, 0.22 ) * ( saltGain * saltWrap );
`;
const dielectric=`
  float saltSpec = saltSkinAmount * vSaltSkin.r * vSaltSkin.a * ( 1.0 - metalnessFactor );
  if ( saltSpec > 0.0 ) {
    material.specularColor = mix( material.specularColor, vec3( 0.028 ), saltSpec );
    material.specularColorBlended = mix( material.specularColor, diffuseColor.rgb, metalnessFactor );
    float saltRoughness = min( 1.0, clamp( roughnessFactor, 0.42, 0.58 ) + geometryRoughness );
    material.roughness = mix( material.roughness, saltRoughness, saltSpec );
  }
`;
function augment(shader,strength){
  if(!supported(shader))return false;
  const physical=ShaderChunk.lights_physical_pars_fragment.replace(direct,scatter+direct);
  shader.vertexShader=shader.vertexShader
    .replace(common,common+'\nattribute vec4 saltSkin;\nvarying vec4 vSaltSkin;')
    .replace(begin,begin+'\nvSaltSkin = saltSkin;');
  shader.fragmentShader=shader.fragmentShader
    .replace(pars,'varying vec4 vSaltSkin;\nuniform float saltSkinAmount;\n'+physical)
    .replace(surface,surface+dielectric);
  shader.uniforms.saltSkinAmount=strength;
  return true
}

// Light carried through thin parts (ears, nostrils, fingers) when the sun stands behind them. Shadowed like the rest.
const through=`
  float saltThin = 1.0 - clamp( dot( geometryNormal, geometryViewDir ), 0.0, 1.0 );
  float saltBack = pow( max( 0.0, - dot( geometryViewDir, directLight.direction ) ), 3.0 ) * saltThin * saltThin;
  irradiance += directLight.color * vec3( 0.60, 0.17, 0.07 ) * ( saltGain * vSaltSkinField.g * saltBack );
`;

// Salt's sun visibility for the terms this hook adds, when the VisBuffer or the sun-shadow bind sits inside it.
const SKIN_VIS=`float saltSkinLightVis(vec3 dir){
  float v=1.0;
#ifdef SALT_VIS
  if(dot(dir,saltVisSunView)>0.99996)v*=saltVis.g;
#endif
#ifdef SALT_SUN_BOUND
  if(dot(dir,saltSunBoundDir)>0.99996)v*=saltSunBound;
#endif
  return v;
}
`;

/**
 * Register the same scattering as a shader hook. It composes with every other hook, with skinning, instancing, morphs
 * and with both Standard and Physical materials. Without `coverage` it reads the saltSkin attribute of setSkinMask.
 * `coverage` is a GLSL vec4 expression (coverage, thinness, diffuse wrap, dielectric), evaluated per fragment.
 * `direct` is GLSL that runs for every direct light before the diffuse term, for example a hair highlight.
 */
export function hookSkin(material,{amount=1,coverage=null,direct:extra='',pars='',classAttribute=false}={}){
  if(!material?.isMeshStandardMaterial)throw TypeError('hookSkin expects a MeshStandardMaterial or MeshPhysicalMaterial');
  if(coverage!==null&&typeof coverage!=='string')throw TypeError('coverage expects a GLSL vec4 expression');
  const chunk=ShaderChunk.lights_physical_pars_fragment;
  if(!once(chunk,direct)||!once(ShaderChunk.lights_physical_fragment,'float geometryRoughness ='))return null;
  const strength={value:unit(amount)},id='salt-skin';
  const classGate=classAttribute?' * float(vSaltActorClass < 0.5)':'';
  const hook=hookMaterial(material,id,patch=>{
    patch.uniforms({saltSkinAmount:strength});
    // aSaltActorClass may already be declared (the actor shading hook): declare it only once.
    const classDecl=(/\b(?:attribute|in)\s+float\s+aSaltActorClass\b/.test(patch.shader.vertexShader)?'':'attribute float aSaltActorClass;\n')+'varying float vSaltActorClass;';
    if(coverage===null){
      patch.vertex('common','attribute vec4 saltSkin;\nvarying vec4 vSaltSkin;'+(classAttribute?'\n'+classDecl:''));
      patch.vertex('begin_vertex','vSaltSkin = saltSkin;'+(classAttribute?'\nvSaltActorClass = aSaltActorClass;':''))
    }else if(classAttribute){
      patch.vertex('common',classDecl);
      patch.vertex('begin_vertex','vSaltActorClass = aSaltActorClass;')
    }
    let sc=scatterOf('vSaltSkinField'),di=dielectricOf('vSaltSkinField');
    if(classAttribute){
      sc=sc.replace('1.0 - material.metalness )','1.0 - material.metalness )'+classGate);
      di=di.replace('1.0 - metalnessFactor )','1.0 - metalnessFactor )'+classGate)
    }
    patch.fragment('lights_physical_pars_fragment',(coverage===null?'varying vec4 vSaltSkin;\n':'')+(classAttribute?'varying float vSaltActorClass;\n':'')+
      'uniform float saltSkinAmount;\nvec4 vSaltSkinField;\n'+pars+'\n'+SKIN_VIS+
      'void saltSkinDirect(const in IncidentLight directLight,const in vec3 geometryPosition,const in vec3 geometryNormal,const in vec3 geometryViewDir,const in vec3 geometryClearcoatNormal,const in PhysicalMaterial material,inout ReflectedLight reflectedLight){\n'+
      'vec3 saltSkinD0=reflectedLight.directDiffuse;\n'+
      'RE_Direct(directLight,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);\n'+
      'float dotNL=saturate(dot(geometryNormal,directLight.direction));\n'+
      'vec3 irradiance=vec3(0.0);\n'+
      sc+through+extra+
      'reflectedLight.directDiffuse+=irradiance*BRDF_Lambert(material.diffuseContribution)*saltSkinLightVis(directLight.direction);\n'+
      'reflectedLight.directDiffuse=max(reflectedLight.directDiffuse,saltSkinD0);\n}\n'+
      '#undef RE_Direct\n#define RE_Direct saltSkinDirect');
    patch.fragment('lights_physical_fragment','vSaltSkinField = '+(coverage??'vSaltSkin')+';','before');
    patch.fragment('lights_physical_fragment',di)
  });
  return {
    get active(){return hook.active},
    get amount(){return strength.value},
    set amount(value){strength.value=unit(value)},
    remove:()=>hook.remove()
  }
}

export function skinLighting(mesh,{mask,amount=1}={}){
  const original=mesh?.material,geometry=mesh?.geometry;
  if(!mesh?.isMesh||!original?.isMeshStandardMaterial||original.isMeshPhysicalMaterial||
    !geometry?.attributes.position||!supported(ShaderLib.standard))return null;
  if(installed.has(mesh))throw Error('Skin lighting already installed');
  const strength={value:unit(amount)};
  if(mask!==undefined)setSkinMask(geometry,mask);
  if(!valid(geometry.getAttribute(field),geometry.attributes.position.count))return null;
  const material=original.clone();
  material.defines={...original.defines};
  material.onBeforeRender=original.onBeforeRender;
  let applied=null,disposed=false;
  material.onBeforeCompile=function(shader,renderer){
    original.onBeforeCompile.call(this,shader,renderer);
    applied=augment(shader,strength)
  };
  material.customProgramCacheKey=()=>original.customProgramCacheKey()+'|salt-skin-187-v1';
  installed.add(mesh);
  if(amount)mesh.material=material;
  return {
    get applied(){return applied},
    get amount(){return strength.value},
    set amount(value){
      if(disposed)throw Error('Skin lighting is disposed');
      strength.value=unit(value);
      if(mesh.material===material||mesh.material===original)mesh.material=value?material:original
    },
    dispose(){
      if(disposed)return;
      disposed=true;installed.delete(mesh);
      if(mesh.material===material)mesh.material=original;
      material.dispose()
    }
  }
}
