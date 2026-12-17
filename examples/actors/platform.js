import {
  Color,DirectionalLight,HemisphereLight,Mesh,MeshBasicMaterial,NeutralToneMapping,PCFShadowMap,
  PlaneGeometry,ShadowMaterial,ShaderMaterial,Vector2,Vector3
} from 'three';
import {settled} from '../../engine/runtime.js';
import {compileForTarget} from '../../engine/context.js';
import {noiseMap} from '../../engine/lighting.js';
import {PlanarReflection,ViewTarget} from '../../engine/planar.js';
import {smooth} from '../../engine/math.js';
import {terminus} from './nordhafen.js';

// The platform, shoes and character share the camera and depth buffer. The
// distant hall has a separate focus plane so a bright window can never bleed
// across a dark eyebrow, the fibres of the crop or an individual finger.
function focusPlane(stage,background){
  const spread=new Vector2(),taps={value:0};
  const sheet=new Mesh(stage.own(new PlaneGeometry(2,2)),stage.own(new ShaderMaterial({
    name:'Station lens',depthWrite:false,uniforms:{picture:{value:background.target.texture},
      spread:{value:spread},level:taps},
    vertexShader:`
      varying vec2 tex;
      void main(){
        gl_Position=vec4(position.xy,.999998,1.);
        tex=uv;
      }`,
    fragmentShader:`
      uniform sampler2D picture;
      uniform vec2 spread;
      uniform float level;
      varying vec2 tex;
      void main(){
        vec3 c=texture2D(picture,tex).rgb;
        if(spread.y>.00045){
          vec3 b=vec3(0.);
          float sum=0.;
          vec2 dir=vec2(.57735,.8165);
          for(int i=0;i<7;i++){
            // Equal-area annuli and a golden angle. Subsample a prefiltered
            // level so very bright practical lights retain a smooth circle.
            vec2 tap=dir*sqrt((float(i)+.5)/7.);
            vec3 col=textureLod(picture,tex+tap*spread,level).rgb;
            float weight=1.+min(2.,col.r*.56+col.b*.19);
            b+=col*weight;sum+=weight;
            dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
          }
          c=mix(c,b/sum,smoothstep(.00045,.0019,spread.y));
        }
        vec2 v=tex-.5;
        float vignette=1.-.56*dot(v,v);
        c=mix(c,vec3(.014,.038,.057),.078);
        gl_FragColor=vec4(c*vignette*.697,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })));
  sheet.name='Defocused hall';sheet.frustumCulled=false;sheet.renderOrder=10;
  stage.scene.add(sheet);
  return {sheet,focus(height){
    const lens=.018*smooth(1.94,.39,height)+.0012*smooth(2.84,.7,height);
    spread.set(lens/stage.camera.aspect,lens);
    taps.value=Math.max(0,Math.log2(Math.max(1,lens*background.target.height*.773)))
  }}
}

function feet(actor,light){
  const anchors=[],points=[];
  for(const sign of [-1,1]){
    const side=sign<0?'Right':'Left';
    const heel=actor.root.getObjectByName(side+'Foot');
    const toe=actor.root.getObjectByName(side+'ToeBase')??heel;
    const h=light?new Vector3(.144*sign,.005,-.107):new Vector3(.112*sign,0,-.045);
    const t=light?new Vector3(.168*sign,.005,.089):new Vector3(.16*sign,.002,.146);
    anchors.push({heel,toe,h:heel.worldToLocal(h),t:toe.worldToLocal(t)});
    points.push(new Vector3(),new Vector3())
  }
  const actorPoints=['Hips',light?'Chest':'Spine2','Head','LeftForeArm','LeftHand','RightForeArm','RightHand','LeftLeg','RightLeg']
    .map(name=>actor.root.getObjectByName(name));
  const contactY=[.126,.124,.114,.05,.058,.05,.058,.072,.072];
  for(const _ of actorPoints)points.push(new Vector3());
  const load={value:0};
  return {points,load,update(near=0){
    load.value=near;
    if(near>.005)for(let i=0;i<actorPoints.length;i++){
      const p=actorPoints[i].getWorldPosition(points[4+i]);
      p.y-=contactY[i]
    }
    for(let i=0;i<2;i++){
      const {toe,heel,t,h}=anchors[i];
      toe.updateWorldMatrix(true,false);
      points[2*i].copy(h).applyMatrix4(heel.matrixWorld);
      points[2*i+1].copy(t).applyMatrix4(toe.matrixWorld)
    }
  }}
}

function wetPaving(stage,mirror,anchors){
  const material=stage.own(new ShadowMaterial({opacity:.55,transparent:false}));
  const noise=stage.own(noiseMap(256,211));
  material.customProgramCacheKey=()=> 'salt-station-paving-v2';
  material.onBeforeCompile=shader=>{
    const v='#include <begin_vertex>',f='#include <tonemapping_fragment>';
    Object.assign(shader.uniforms,mirror.uniforms,{contacts:{value:anchors.points},bodyLoad:anchors.load,grit:{value:noise}});
    shader.vertexShader='varying vec3 P;\n'+shader.vertexShader.replace(v,v+'\nP=(modelMatrix*vec4(position,1.)).xyz;');
    shader.fragmentShader=`
      varying vec3 P;
      uniform vec3 contacts[13];
      uniform float bodyLoad;
      uniform sampler2D grit;
      vec3 environmentColor(vec3 ray,float rough){return vec3(.115,.17,.22);}
      float bandShadow(vec3 heel,vec3 toe,float width){
        vec2 axis=toe.xz-heel.xz;
        float t=clamp(dot(P.xz-heel.xz,axis)/max(dot(axis,axis),.0001),0.,1.);
        vec3 p=mix(heel,toe,t);
        float h=max(p.y,0.);
        vec2 d=(P.xz-p.xz)/(width+.53*h);
        return .72*exp2(-2.2*dot(d,d))/(1.+19.*h);
      }
    `+mirror.header+shader.fragmentShader.replace(f,`
      vec2 uv=P.xz;
      vec2 tile=uv*vec2(1.34,2.38);
      tile.x+=mod(floor(tile.y),2.)*.5;
      float slab=texture2D(grit,(floor(tile)+.5)/256.).r;
      vec2 joint=.5-abs(fract(tile)-.5);
      float e=min(joint.x,joint.y*.62);
      float aa=max(.002,fwidth(e));
      float grout=1.-smoothstep(.004-aa,.009+aa,e);
      float aggregate=texture2D(grit,uv*.85).r;
      float scratches=texture2D(grit,uv*vec2(.076,.29)).r;
      float damp=texture2D(grit,uv*.0069).r*.52+texture2D(grit,uv*.031).r*.22+slab*.26;
      float pooling=smoothstep(.36,.6,damp+aggregate*.083-grout*.2);
      vec3 base=mix(vec3(.045,.065,.077),vec3(.101,.119,.13),slab);
      float line=abs(uv.y+2.42);
      float paint=(1.-smoothstep(.058,.067,line))+.72*(1.-smoothstep(.012,.019,abs(line-.103)));
      base=mix(base,vec3(.46,.29,.098),paint*smoothstep(.016,.44,aggregate));
      base*=.7+.51*aggregate+.26*scratches;
      base*=1.-.69*grout-.34*pooling;
      vec3 eye=normalize(cameraPosition-P);
      vec2 ripple=vec2(scratches-.5,aggregate-.5)*(.21-.143*pooling);
      vec3 ray=reflect(-eye,normalize(vec3(ripple.x,1.,ripple.y)));
      vec3 spec=planarReflection(P,ray,.426-.321*pooling);
      float wet=.079+.42*pooling*(1.-grout);
      float gloss=wet*(.46+.76*pow(1.-eye.y,3.));
      // Low morning light breaks through the glazed bays of the hall.
      float bay=abs(fract(dot(uv,vec2(.237,.104))-.19)-.5);
      float sun=(1.-smoothstep(.225,.318,bay))*(.50+.50*smoothstep(.011,.042,bay));
      vec3 c=base*(1.+vec3(.69,.39,.14)*sun)+gloss*spec;
      float contact=max(bandShadow(contacts[0],contacts[1],.102),bandShadow(contacts[2],contacts[3],.102));
      if(bodyLoad>.005){
        float body=max(bandShadow(contacts[4],contacts[5],.26),bandShadow(contacts[5],contacts[6],.182));
        body=max(body,bandShadow(contacts[7],contacts[8],.092));
        body=max(body,bandShadow(contacts[9],contacts[10],.092));
        body=max(body,bandShadow(contacts[11],contacts[2],.118));
        body=max(body,bandShadow(contacts[12],contacts[0],.118));
        contact=max(contact,body*bodyLoad);
      }
      float shadow=gl_FragColor.a;
      c*=max(.05,(1.-contact)*(1.-shadow));
      gl_FragColor=vec4(mix(c,vec3(.073,.139,.174),smoothstep(8.,28.,length(cameraPosition-P))),1.);
    `+f)
  };
  const floor=new Mesh(stage.own(new PlaneGeometry(80,9.76)),material);
  floor.rotation.x=-Math.PI*.5;floor.position.set(0,-.001,2);
  floor.receiveShadow=true;floor.name='Wet sandstone';
  stage.scene.add(floor);
  return floor
}

function lighting(stage,light){
  const {scene,renderer}=stage;
  renderer.toneMapping=NeutralToneMapping;renderer.toneMappingExposure=1.04;
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=PCFShadowMap;
  renderer.shadowMap.autoUpdate=false;
  const key=new DirectionalLight(0xffdfbe,3.27);
  const rim=new DirectionalLight(0xffba70,4.52);
  const fill=new DirectionalLight(0x9acaee,1.02);
  const hemisphere=new HemisphereLight(0xbde2ff,0xd1ad94,1.04);
  const keyAt=new Vector3(-2.74,3.56,2.38),rimAt=new Vector3(2.27,2.4,-3.04);
  key.position.copy(keyAt);rim.position.copy(rimAt);key.target.position.y=rim.target.position.y=.9;
  fill.position.set(1.88,.89,2.21);
  scene.add(key,key.target,rim,rim.target,fill,hemisphere);
  key.castShadow=true;
  key.shadow.mapSize.setScalar(stage.width<=680?768:1024);
  Object.assign(key.shadow.camera,{left:-1.64,right:1.64,bottom:-1.64,top:1.64,near:.1,far:10});
  key.shadow.camera.updateProjectionMatrix();key.shadow.normalBias=.004;key.shadow.bias=-.00012;
  key.shadow.radius=light?4:stage.width<=680?6:8;
  stage.own(key.shadow);
  const cool=new Color(0x87caed),warm=new Color(0xffae6d);
  const sky=new Color(0xc2e1ff),warmKey=new Color(0xffdbac),diffuse=new Color(0xffddbe);
  return {key,rim,hemisphere,update(pos,station,yaw,strength){
    key.target.position.copy(pos);key.target.position.y+=.9;
    key.position.copy(pos).add(keyAt);
    rim.target.position.copy(key.target.position);rim.position.copy(pos).add(rimAt);
    const a=station.light;
    const stripe=.237*pos.x+.104*pos.z-.19;
    const bay=Math.abs(stripe-Math.floor(stripe)-.5);
    const sun=strength*smooth(.345,.193,bay);
    key.intensity=(light?2.16:2.99)+.64*a+.96*sun;
    key.color.copy(sky).lerp(warmKey,Math.min(1,.25+.45*a+.56*sun));
    const front=smooth(.04,.77,.596*Math.sin(yaw)-.802*Math.cos(yaw));
    rim.intensity=((light?2.45:3.98)+2.32*a+1.25*sun)*(1-.234*front);
    rim.color.copy(cool).lerp(warm,Math.min(1,.08+.47*station.level+.37*a+.52*sun))
      .lerp(diffuse,.49*front);
    fill.intensity=1.06+.19*a
  }}
}

export function platform(stage,actor,light){
  const {scene,camera,renderer}=stage;
  const hdr=renderer.extensions.has('EXT_color_buffer_float');
  const hall=terminus(stage),room=hall.room;
  const background=stage.own(new ViewTarget({hdr,mips:true}));
  const optics=focusPlane(stage,background);
  const anchors=feet(actor,light),lights=lighting(stage,light);
  const mirror=stage.own(new PlanarReflection({hdr,point:[0,-.001,0],distortion:.57,blur:.24}));
  const floor=wetPaving(stage,mirror,anchors);
  const distant=camera.clone(),focus=new Vector3();
  room.background=scene.background=new Color(.073,.151,.202);
  room.visible=false;
  mirror.ignored.add(floor);mirror.ignored.add(optics.sheet);
  // Only the feet and lower legs are visible in this shallow reflection.
  // Reuse the skinned silhouette without compiling another skin/hair pass.
  const shoes=actor.root.getObjectByName(light?'Body':'Wardrobe');
  const sole=stage.own(new MeshBasicMaterial({color:0x1e2831}));
  renderer.info.autoReset=false;
  let height=0;
  function capture(){
    const {x:w,y:h}=stage.dimensions;
    const resolution=Math.min(stage.width<=680?.68:.76,1080/w,820/h);
    background.setSize(Math.round(w*resolution),Math.round(h*resolution));
    optics.focus(height);
    distant.copy(camera);distant.far=67;
    // At the rear of the orbit the camera may cross the track. Cut away
    // foreground girders on that side of the focal plane only.
    distant.near=Math.max(.12,.5*height/Math.tan(camera.fov*Math.PI/360)-.82);
    distant.updateProjectionMatrix();distant.updateMatrixWorld();
    const shadow=renderer.shadowMap.needsUpdate;
    room.visible=true;renderer.shadowMap.needsUpdate=false;
    try{
      background.camera=distant;
      background.render(renderer,room,distant,stage.frame);
      if(floor.visible){
        const scale=Math.min(.5,564/w,406/h);
        mirror.setSize(Math.round(w*scale),Math.round(h*scale));
        const surface=shoes.material;shoes.material=sole;
        try{mirror.capture(renderer,scene,camera,stage.frame)}
        finally{shoes.material=surface}
      }
    }finally{room.visible=false;renderer.shadowMap.needsUpdate=shadow}
  }
  stage.use(capture);
  return {lights,hall,
    update(time,h,changed,ride){
      height=h;
      const near=ride?.low??0,visible=h>1.5||near>.035;
      const dirty=changed||visible!==floor.visible;
      floor.visible=visible;
      hall.update(time,actor.root.position);
      focus.copy(ride?.focus??actor.root.position);focus.y=-.46*near;
      lights.update(focus,hall,actor.root.rotation.y,Math.max(near,smooth(1.43,2.1,h)));
      if(visible&&dirty)anchors.update(near);
      renderer.shadowMap.needsUpdate=dirty&&(visible||light)
    },
    warmup(){
      actor.root.traverse(node=>{if(node.isMesh&&node!==shoes)mirror.ignored.add(node)});
      room.visible=true;
      try{return compileForTarget(renderer,room,camera,undefined,background.target)}
      finally{room.visible=false}
    },
    async prime(signal){
      scene.add(room);
      // Warm the actual shadow, reflection and default-framebuffer variants.
      // This is a real draw behind the loading screen, before time starts.
      const original=camera.clone(),seen=floor.visible,framing=height;
      try{
        height=2.28;floor.visible=true;anchors.update();
        camera.position.set(-1.65,.96,3.24);camera.fov=34;
        camera.lookAt(0,.965,0);camera.updateProjectionMatrix();camera.updateMatrixWorld();
        renderer.shadowMap.needsUpdate=true;
        capture();renderer.render(scene,camera);
        await settled(renderer,{signal})
      }finally{
        camera.copy(original);height=framing;floor.visible=seen;
        renderer.shadowMap.needsUpdate=light||seen
      }
    }
  }
}
