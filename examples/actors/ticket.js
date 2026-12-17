import {
  DoubleSide,Group,Mesh,MeshStandardMaterial,PlaneGeometry,Quaternion,Raycaster,Vector2,Vector3
} from 'three';
import {solveTwoBone} from '../../engine/models.js';
import {random,smooth,TAU} from '../../engine/math.js';
import {paint} from './nordhafen.js';

function coupon(g,w,h){
  const rnd=random(719);
  const blue='#163541',red='#9d3423';
  const base=g.createLinearGradient(0,0,w,h);
  base.addColorStop(0,'#deb575');base.addColorStop(.38,'#ffecb6');base.addColorStop(.56,'#ecd19c');
  base.addColorStop(.62,'#ffedbc');base.addColorStop(1,'#e1c48f');
  g.fillStyle=base;g.fillRect(0,0,w,h);
  for(let i=0;i<14000;i++){
    g.fillStyle=i%3?'#713c2610':'#fcf0ce84';
    g.fillRect(w*rnd(),h*rnd(),1+3*rnd(),.5+2*rnd())
  }
  g.lineWidth=1.5;g.strokeStyle='#45837667';
  for(let i=0;i<61;i++){
    g.beginPath();
    for(let n=0;n<=120;n++){
      const x=w*n/120;
      g.lineTo(x,7*i+27+17*Math.sin(.056*x+.17*i)+12*Math.cos(.032*x+.48*i))
    }
    g.stroke()
  }
  g.lineWidth=8;g.strokeStyle=blue;g.strokeRect(17,17,w-34,h-34);
  g.lineWidth=3;g.strokeRect(28,28,w-56,h-56);
  g.fillStyle=blue;g.fillRect(37,39,775,68);g.fillRect(40,373,765,2);
  g.fillStyle='#feebbc';g.font='600 42px Georgia';g.fillText('N O R D H A F E N     ·     21.10',84,88);
  g.fillStyle=red;g.font='bold 45px Georgia';g.fillText('F A H R K A R T E',76,175);
  g.fillStyle=blue;g.font='bold 95px Georgia';g.fillText('KÜSTENBAD',69,276,700);
  g.font='600 42px Georgia';g.fillText('GLEIS   3     ·     WAGEN   6',78,347);
  g.fillStyle=red;g.font='bold 39px Consolas, monospace';g.fillText('034782   AB',475,426);
  g.strokeStyle=red;g.lineWidth=7;g.strokeRect(855,47,122,144);
  g.font='bold 82px Georgia';g.fillText('II',884,144);
  g.beginPath();g.arc(918,334,51,0,TAU);g.stroke();
  g.lineWidth=2;g.beginPath();g.arc(918,334,61,0,TAU);g.stroke();
  g.globalCompositeOperation='destination-out';
  for(let i=0;i<17;i++){g.beginPath();g.arc(828,i*30,7,0,TAU);g.fill()}
  for(const x of [0,w]){g.beginPath();g.arc(x,h*.5,26,0,TAU);g.fill()}
}

function cancellation(g,w,h){
  g.translate(647,247);g.rotate(-.43);
  g.strokeStyle='#b30f13';g.fillStyle='#b30f13';
  for(const r of [143,131,84]){
    g.lineWidth=r===143?9:4;g.beginPath();g.arc(0,0,r,0,TAU);g.stroke()
  }
  g.font='bold 37px Georgia';g.textAlign='center';
  const label='NORDHAFEN  ·  3  ·  ';
  for(let i=0;i<label.length;i++){
    g.save();g.rotate(i*TAU/label.length-.96);g.fillText(label[i],0,-95);g.restore()
  }
  g.fillRect(-134,-38,268,75);g.fillStyle='#f9ddaf';g.font='bold 41px Arial';
  g.fillText('ENTWERTET',0,15,244)
}

function card(stage){
  const print=paint(stage,1024,480,coupon),stamp=paint(stage,1024,480,cancellation);
  const material=stage.own(new MeshStandardMaterial({
    name:'Letterpress on card',map:print,roughness:.72,side:DoubleSide,alphaTest:.47
  }));
  const uniforms={stamp:{value:stamp},stamped:{value:0},exposed:{value:0},flutter:{value:0}};
  material.customProgramCacheKey=()=> 'salt-coupon-1';
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,uniforms);
    const v='#include <begin_vertex>',f='#include <map_fragment>';
    shader.vertexShader='uniform float flutter;\n'+shader.vertexShader.replace(v,v+`
      float flex=smoothstep(.02,.88,uv.x);
      transformed.z+=flex*(.0038*sin(uv.x*5.+flutter)+.002*uv.y);
    `);
    shader.fragmentShader='uniform sampler2D stamp;\nuniform float stamped,exposed;\n'
      +shader.fragmentShader.replace(f,f+`
        if(vMapUv.y<1.-exposed)discard;
        vec4 mark=texture2D(stamp,vMapUv);
        diffuseColor.rgb=mix(diffuseColor.rgb,mark.rgb,mark.a*stamped*.88);
        if(stamped>.5&&length((vMapUv-vec2(.8965,.304))*vec2(2.133,1.))<.069)discard;
      `)
  };
  const page=new Mesh(stage.own(new PlaneGeometry(.167,.0783,12,4)),material);
  page.name='Nordhafen to Küstenbad';
  return {page,uniforms}
}

const ex=new Vector3(1,0,0),ey=new Vector3(0,1,0),ez=new Vector3(0,0,1);
const q=new Quaternion(),tmp=new Quaternion(),bone=new Quaternion();
const wrist=new Vector3(),pole=new Vector3();
const pulse=(t,a,b,c,d)=>smooth(a,b,t)*smooth(d,c,t);
export function fare(stage,actor,button,refresh,onPunch){
  const {root}=actor,get=id=>root.getObjectByName('Right'+id);
  const upper=get('Arm'),lower=get('ForeArm'),hand=get('Hand');
  // The relaxed curled hand in Think provides anatomically coherent finger
  // rotations on this particular rig. Capture once before starting the mixer.
  actor.sample('Think',1.2);
  const hold=hand.getWorldQuaternion(new Quaternion()),grip=[];
  hand.traverse(node=>{if(node.isBone&&node!==hand)grip.push([node,node.quaternion.clone()])});
  actor.stop();
  const {page,uniforms}=card(stage);
  const mount=new Group();mount.name='Grip';
  mount.quaternion.copy(hold).invert();hand.add(mount);mount.add(page);
  // 17 mm between the wrist plane and paper at the pinched corner. The
  // index curls over the front, the thumb behind it. The joint carries both.
  page.position.set(.13,.118,.023);
  page.rotation.set(.013,-.064,-.037);
  page.visible=false;
  const ray=new Raycaster(),cursor=new Vector2(),point=new Vector3(),saved=new Vector3();
  let active=false,stamped=false,queued=false,canPunch=false,hitTime=-1;
  function label(){
    button.textContent=stamped?'Neue Fahrkarte':queued?'Wird gelocht …':'Karte lochen';
    button.setAttribute('aria-pressed',String(stamped))
  }
  function punch(){
    queued=false;stamped=true;hitTime=stage.time;uniforms.stamped.value=1;
    label();onPunch?.()
  }
  function validate(){
    if(!active)return;
    if(stage.paused&&!canPunch&&!stamped){
      const slider=document.querySelector('#time');slider.value='2.43';slider.dispatchEvent(new Event('input'))
    }
    if(stamped){
      stamped=false;uniforms.stamped.value=0;hitTime=-1
    }else if(canPunch)punch();
    else queued=!queued;
    label();refresh()
  }
  button.onclick=validate;
  const api={page,attention:0,smile:0,
    hit(x,y){
      if(!page.visible||!active)return false;
      const r=stage.canvas.getBoundingClientRect();
      cursor.set((x-r.left)/r.width*2-1,1-(y-r.top)/r.height*2);
      ray.setFromCamera(cursor,stage.camera);
      if(!ray.intersectObject(page,false).length)return false;
      if(!stamped)validate();
      return true
    },
    target(camera){
      if(!active||api.attention===0)return camera.position;
      page.getWorldPosition(point);saved.copy(camera.position);
      return saved.lerp(point,api.attention)
    },
    pose(selected,t){
      if(active!==selected){
        active=selected;button.hidden=!active;queued=stamped=false;hitTime=-1;
        uniforms.stamped.value=0;label()
      }
      api.attention=0;api.smile=0;
      if(!selected){page.visible=false;return}
      const take=pulse(t,.045,.749,5.93,6.461);
      const offer=pulse(t,.729,1.845,4.811,5.926);
      const unfold=pulse(t,.809,1.088,5.636,5.85);
      const beat=hitTime<0?0:pulse(stage.time-hitTime,0,.071,.074,.29);
      canPunch=offer>.8;
      if(canPunch&&queued)punch();
      page.visible=unfold>.001;
      uniforms.exposed.value=unfold;uniforms.flutter.value=2*t+beat;
      api.attention=Math.max(pulse(t,.24,.814,1.358,2.1),pulse(t,4.674,5.292,5.632,6.28))*.94;
      api.smile=offer*(stamped?.51:.17);
      if(take===0)return;
      const tremor=.0048*Math.sin(t*5.2)+.0024*Math.sin(t*3.47);
      wrist.set(-.252+.052*offer+tremor,.949+.405*offer-.014*beat+.71*tremor,
        .119+.26*offer+.081*Math.sin(Math.PI*offer)-.026*beat);
      wrist.applyQuaternion(root.quaternion).add(root.position);
      pole.set(-.422,-1,-.38).applyQuaternion(root.quaternion);
      solveTwoBone(upper,lower,hand,wrist,pole,take);
      q.copy(root.quaternion)
        .multiply(tmp.setFromAxisAngle(ey,.074+.24*offer+tremor*1.6))
        .multiply(tmp.setFromAxisAngle(ez,-.788+.85*offer+.034*Math.sin(t*3.1)))
        .multiply(tmp.setFromAxisAngle(ex,.16-.24*offer-.046*Math.cos(t*4.8)-.115*beat))
        .multiply(hold);
      bone.copy(lower.getWorldQuaternion(tmp)).invert().multiply(q);
      hand.quaternion.slerp(bone,take);
      for(const [joint,rot] of grip)joint.quaternion.slerp(rot,take)
    },
    dispose(){mount.removeFromParent();button.onclick=null}
  };
  return api
}
