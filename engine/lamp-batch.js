import {
  AdditiveBlending,BufferAttribute,BufferGeometry,Color,DoubleSide,Mesh,ShaderMaterial,Vector2
} from 'three';

function quads(count,names,order){
  const g=new BufferGeometry(),n=count*4;
  for(const name of names)g.setAttribute(name,new BufferAttribute(new Float32Array(n*3),3));
  const indices=n>65535?new Uint32Array(6*count):new Uint16Array(6*count);
  for(let i=0;i<count;i++)for(let j=0;j<6;j++)indices[i*6+j]=i*4+order[j];
  g.setIndex(new BufferAttribute(indices,1));
  return g
}
function lights(g,order,options){
  const m=new ShaderMaterial({...options,transparent:true,side:DoubleSide,forceSinglePass:true,
    depthWrite:false,blending:AdditiveBlending});
  const mesh=new Mesh(g,m);
  // Vertices expand in the shader. The unexpanded centres alone cannot
  // bound a lamp that reaches into the view from outside the frame.
  mesh.frustumCulled=false;mesh.renderOrder=order;
  return mesh
}

// A group of local halos uses one depth-tested draw and a shared gain.
export function lampHalos(emitters,{gain=1,renderOrder=8}={}){
  if(!(gain>=0&&Number.isFinite(gain)))throw RangeError('Expected nonnegative halo gain.');
  const g=quads(emitters.length,['position','spectrum','corner'],[0,2,1,1,2,3]);
  const {position,spectrum,corner}=g.attributes;
  for(let i=0;i<emitters.length;i++){
    const [x,y,z,red,green,blue,radius]=emitters[i];
    if(!(radius>0&&Number.isFinite(x+y+z+red+green+blue+radius)))
      throw RangeError('Expected a finite lamp and positive radius.');
    for(let j=0;j<4;j++){
      const k=4*i+j;
      position.setXYZ(k,x,y,z);spectrum.setXYZ(k,red,green,blue);
      corner.setXYZ(k,j&2?radius:-radius,j&1?radius:-radius,radius)
    }
  }
  return lights(g,renderOrder,{
    uniforms:{gain:{value:gain}},
    vertexShader:`
      attribute vec3 spectrum,corner;
      varying vec3 energy;
      varying vec2 offset;
      void main(){
        vec4 mv=modelViewMatrix*vec4(position,1.);
        energy=spectrum*smoothstep(.04,corner.z*.7+.12,-mv.z);
        offset=corner.xy/corner.z;
        mv.xyz+=vec3(corner.xy,min(-.1*mv.z,.12*corner.z));
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader:`
      varying vec3 energy;
      varying vec2 offset;
      uniform float gain;
      void main(){
        float q=length(offset);
        float halo=pow(max(0.,1.-q),3.)*.52+exp2(-q*15.);
        gl_FragColor=vec4(energy,gain*halo);
        #include <colorspace_fragment>
      }`
  })
}

// Project the centre line of each cone and expand it towards the viewer.
// Fade on axial views where a flat cross section would expose the trick.
export function lampShafts(emitters,{noise,time={value:0},sweep,renderOrder=5}={}){
  if(!noise?.isTexture||!Number.isFinite(time?.value))throw TypeError('Expected a noise texture and clock uniform.');
  if(sweep&&!(sweep.length===2&&sweep.every(Number.isFinite)))throw RangeError('Expected angular speed and phase.');
  const g=quads(emitters.length,['position','beam','span','energy'],[0,1,2,1,3,2]);
  const {position,beam,span,energy}=g.attributes,colour=new Color();
  for(let i=0;i<emitters.length;i++){
    const [x,y,z,dx,dy,dz,radius,tip,tint,intensity]=emitters[i];
    if(!(Math.hypot(dx,dy,dz)>0&&radius>=0&&tip>=0&&intensity>=0&&
      Number.isFinite(x+y+z+dx+dy+dz+radius+tip+intensity)))throw RangeError('Invalid shaft length, width or light.');
    colour.set(tint).multiplyScalar(intensity);
    for(let j=0;j<4;j++){
      const k=4*i+j;
      position.setXYZ(k,x,y,z);beam.setXYZ(k,dx,dy,dz);
      span.setXYZ(k,j>>1,j&1?1:-1,j&2?tip:radius);
      energy.setXYZ(k,colour.r,colour.g,colour.b)
    }
  }
  return lights(g,renderOrder,{
    uniforms:{mist:{value:noise},clock:time,...(sweep?{lampSweep:{value:new Vector2(...sweep)}}:{})},
    defines:sweep?{SALT_LAMP_SWEEP:1}:{},
    vertexShader:`
      uniform float clock;
      #ifdef SALT_LAMP_SWEEP
        uniform vec2 lampSweep;
      #endif
      attribute vec3 beam,span,energy;
      varying vec3 colour;
      varying vec2 uvBeam;
      void main(){
        vec3 axis=beam;
        #ifdef SALT_LAMP_SWEEP
          float sweep=clock*lampSweep.x+lampSweep.y;
          axis.xz=vec2(-cos(sweep),sin(sweep))*length(beam.xz);
        #endif
        vec3 p=(modelMatrix*vec4(position,1.)).xyz;
        axis=mat3(modelMatrix)*axis;
        vec3 delta=cameraPosition-(p+axis*.5);
        vec3 across=cross(normalize(axis),delta*inversesqrt(max(dot(delta,delta),1.e-8)));
        float angle=length(across);
        p+=axis*span.x+across/max(.01,angle)*span.y*span.z;
        uvBeam=span.xy;
        colour=energy*smoothstep(.04,.44,angle);
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
      }
    `,
    fragmentShader:`
      uniform sampler2D mist;
      uniform float clock;
      varying vec3 colour;
      varying vec2 uvBeam;
      void main(){
        float t=uvBeam.x,x=uvBeam.y;
        vec2 st=vec2(t*.57,x*1.72)+vec2(-.031,.013)*clock;
        float density=.58+.69*texture2D(mist,st).r;
        float light=(1.-x*x);
        float mask=light*light*(1.-smoothstep(.15,1.,t))*smoothstep(.0,.046,t);
        gl_FragColor=vec4(colour,density*mask*.49);
        #include <colorspace_fragment>
      }
    `
  })
}
