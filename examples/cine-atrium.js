import * as T from 'three';
import {staticBatch} from '../engine/batches.js';
import {random,TAU,smooth} from '../engine/math.js';

const {sin,cos,PI}=Math;

// An open observatory. A free camera can turn all the way around both
// levels. The aperture and the sun shadow map see the same fretted arches.
export function atrium({scene,stage,surface,light,sun,low,geometry,materials}){
  const ring=new T.Group(),batch=staticBatch(ring),rng=random(746);
  scene.add(ring);
  const pier=surface(0xffffff,.5,.38,{shadow:false,reflection:.53,
    paint:`
      vec2 freckle=P.xz*.87+P.y*vec2(.34,.21);
      float vein=noiseAt(freckle*.045)+.23*noiseAt(freckle*.29);
      base*=.69+.51*vein;
      rough+=vein*.13;
    `,shade:`
      float torch=exp(-abs(P.y-2.95)*.72);
      color*=.35+.63*sat(N.y);
      color+=base*vec3(1.,.36,.051)*torch*.74;
    `});
  const amber=surface(0xff9f46,.26,.4,{shadow:false,emission:0xff9c34,intensity:10});
  const box=new T.BoxGeometry(1,1,1);
  const post=new T.CylinderGeometry(.42,.5,1,low?10:16);
  const ball=new T.SphereGeometry(.5,8,6);
  const dark=0x343238,copper=0x996543,stone=0x19262c,brass=0xc3985a;
  const count=14,step=TAU/count,r=22.8,x=r*sin(step*.5),z=r*cos(step*.5);
  const top=5.8,profile=[[x-1.11,-.2],[x-1.11,.34],[x-.94,.52],[x-.89,.57],[x-.89,.64],
    [x-.76,.67],[x-.67,.79],[x-.36,.8],[x-.22,.68],[x-.22,-.2],[x-1.11,-.2]];
  const arch=(profile,n)=>new T.LatheGeometry(profile.map(([a,b])=>new T.Vector2(a,b)),n,PI*.5,PI).rotateX(PI/2);
  const crown=arch(profile,low?24:36);
  const lip=arch([[x-.94,.57],[x-.94,.68],[x-.81,.73],[x-.75,.7],[x-.75,.57],[x-.94,.57]],26);
  const tracery=arch([[x-1.51,-.06],[x-1.51,.06],[x-1.39,.06],[x-1.39,-.06],[x-1.51,-.06]],24);
  // Fill the dark spandrels above the apertures with actual side walls.
  const spandrel=new T.Shape();
  spandrel.moveTo(-x,0);spandrel.lineTo(-x,12);spandrel.lineTo(x,12);spandrel.lineTo(x,0);
  spandrel.lineTo(x-.46,0);spandrel.absarc(0,0,x-.46,0,PI,false);spandrel.closePath();
  const opening=new T.Path();
  opening.absarc(0,7.44,1.68,0,TAU,true);spandrel.holes.push(opening);
  const wall=new T.ExtrudeGeometry(spandrel,{depth:.38,bevelEnabled:false,curveSegments:18});
  const rosette=new T.TorusGeometry(1,.088,6,30);
  const roof=new T.BufferGeometry();
  const oculus=6.28,half=oculus*sin(step*.5),high=z-oculus*cos(step*.5);
  roof.setAttribute('position',new T.Float32BufferAttribute([
    -x,0,0,x,0,0,half,6.65,high,-half,6.65,high
  ],3));
  roof.setIndex([0,1,2,2,3,0]);roof.computeVertexNormals();
  const slope=Math.hypot(high,6.65);
  const lampShade=new T.LatheGeometry([[.001,-.15],[.195,-.015],[.228,.04],[.15,.064],[.084,.2],[.001,.3]]
    .map(([a,b])=>new T.Vector2(a,b)),10);
  const {stamp}=batch;
  for(let i=0;i<count;i++){
    const a=step*(i+.33),s=sin(a),c=cos(a);
    function at(geo,m,dx,h,dz,w,hgt,d,color,angle=0){
      stamp(geo,m,z*s+c*dx-s*dz,h,-z*c+s*dx+c*dz,w,hgt,d,color,0,-a,angle)
    }
    const add=(...args)=>at(args[0],pier,...args.slice(1));
    add(crown,0,top,0,1,1,1,dark);
    add(lip,0,top,0,1,1,1,brass);
    add(tracery,0,top,0,1,1,1,copper);
    add(wall,0,top,-.04,1,1,1,stone);
    const roseY=top+7.44;
    add(rosette,0,roseY,.35,1.76,1.76,1.76,copper);
    add(rosette,0,roseY,.14,.48,.48,.75,brass);
    for(let k=0;k<8;k++){
      const tilt=k*PI*.25;
      add(post,-1.05*sin(tilt),roseY+1.05*cos(tilt),.13,.061,1.14,.061,brass,tilt)
    }
    add(box,-x,11.38,.26,.59,12.76,.81,dark);
    add(post,-x,11.38,.67,.41,12.76,.41,copper);
    for(const [h,v,tint]of [[15.63,.18,brass],[16.36,.63,dark],[17.22,.13,copper]]){
      add(box,0,h,.28,2*x,v,1.12,tint)
    }
    add(roof,0,17.8,0,1,1,1,stone);
    add(box,0,24.38,high,half*2,.22,.35,brass);
    stamp(post,pier,s*(z-high*.5),21,-c*(z-high*.5),.19,slope,.19,copper,Math.atan2(high,6.65),-a);
    add(post,-x,1.8,0,1.41,8,1.41,dark);
    for(const [h,w,v,tint]of [[4.83,1.37,.14,brass],[5.16,1.6,.48,copper],
      [5.47,1.98,.15,brass],[5.65,2.1,.22,stone],[.42,1.88,.21,brass]]){
      add(box,-x,h,0,w,v,w,tint)
    }
    for(const side of [-1,1]){
      add(post,side*(x-.85),2.95,0,.62,5.9,.61,stone);
      add(post,side*(x-1.44),2.95,0,.1,5.9,.1,copper);
      const centre=side*(x-2.2);
      const length=3.65+rng()*3.04,y=top+2.35-length;
      add(post,centre,y+length*.5,.1,.047,length,.047,brass);
      add(lampShade,centre,y,.1,1.95,1.1,1.95,copper);
      add(lampShade,centre,y-.98,.1,1.52,1,1.52,brass,PI);
      at(ball,amber,centre,y-.47,.1,.41,.92,.41,0xffffff);
      for(const sign of [-1,1])add(post,centre+.23*sign,y-.47,.1,.042,.98,.042,dark);
      for(let j=0;j<4;j++){
        const a=side*(.43+.75*j);
        add(post,a,.02,.51,.074,1.64,.074,brass);
        at(ball,amber,a,.76,.51,.126,.184,.126,0xffffff)
      }
    }
    add(box,0,-1.62,0,x*2,2.89,1.9,stone);
    for(const h of [-.29,.17,.89])add(box,0,h,.51,x*2,.115,.22,copper);
    add(box,0,-2.14,2,x*2,1.35,5,stone)
  }
  for(const mesh of batch.finish()){
    geometry.add(mesh.geometry);materials.add(mesh.material);stage.own(mesh);
    if(![ball,lampShade,rosette,tracery,lip].includes(mesh.geometry))sun.cast(mesh)
  }
  return gildedDust({scene,stage,light,geometry,materials,low})
}

// Tiny fragments of gold leaf travel with the shot clock. The larger
// release is timed in world seconds, so scrubbing rebuilds exactly one pose.
function gildedDust({scene,stage,light,geometry,materials,low}){
  const count=low?520:1250,seed=random(139),data=new Float32Array(count*3),extra=new Float32Array(count*3);
  for(let i=0;i<count;i++){
    const a=TAU*seed(),r=1.6+seed()*10;
    data[3*i]=cos(a)*r;data[3*i+1]=-.7+seed()*9;data[3*i+2]=sin(a)*r;
    extra[3*i]=seed();extra[3*i+1]=seed();extra[3*i+2]=seed()
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.BufferAttribute(data,3));
  geo.setAttribute('mote',new T.BufferAttribute(extra,3));
  const values=new T.Vector4(),anchor=new T.Vector3();
  const mat=new T.ShaderMaterial({name:'Gold leaf',transparent:true,blending:T.AdditiveBlending,depthWrite:false,
    uniforms:{clockwork:{value:values},heart:{value:anchor},sun:light.uniforms.saltSun},
    vertexShader:`
      attribute vec3 mote;
      uniform vec4 clockwork;
      uniform vec3 heart,sun;
      varying vec3 energy;
      void main(){
        float t=clockwork.x,age=clockwork.y;
        vec3 p=position;
        float twinkle=.5+.5*cos(t*(1.1+2.*mote.x)+mote.z*74.);
        float flicker=.14+.9*twinkle*twinkle;
        float radius=.032*(.19+.81*mote.y*mote.y);
        if(mote.x<.34){
          float a=age*.92+mote.z*6.283185;
          float d=.18+age*(1.7+1.6*mote.x);
          p=heart+vec3(cos(a)*d,.17+(mote.y-.32)*d*1.49,sin(a)*d);
          radius*=clockwork.w;
          flicker*=clockwork.w*3.1;
        }else{
          p+=vec3(cos(t*.35+p.y)*.48,.53*sin(mote.y*57.+t*.67),.36*cos(t*.52+p.x));
        }
        vec4 v=modelViewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*v;
        float d=-v.z;
        gl_PointSize=clamp(radius*clockwork.z*projectionMatrix[1][1]/max(.5,d),1.,21.);
        float rim=.5+.92*pow(max(0.,dot(normalize(p-cameraPosition),sun)),8.);
        energy=vec3(3.2,1.68,.56)*flicker*rim*smoothstep(.35,2.6,d);
      }`,
    fragmentShader:`
      varying vec3 energy;
      void main(){
        vec2 v=gl_PointCoord*2.-1.;
        float r=dot(v,v);
        gl_FragColor=vec4(energy,.72*exp(-r*9.)+.08*(1.-smoothstep(.05,1.,r)));
      }`});
  const dust=new T.Points(geo,mat);
  geometry.add(geo);materials.add(mat);scene.add(dust);dust.frustumCulled=false;
  return (t,w,still,subject)=>{
    anchor.copy(subject);
    const age=Math.max(0,w-.68);
    values.set(still?0:t,age,stage.dimensions.y,still?0:smooth(0,.27,age)*(1.-smooth(1.48,2.7,age)))
  }
}
