import {Mesh,TorusGeometry,SphereGeometry,Vector3,ShaderMaterial,Group} from 'three';
import {pigmentGLSL} from '../engine/rig-tools.js';

// Measurements of the demonstration mesh in millimetres. Project the chin,
// sharpen the zygomatic arch and hollow the cheek below it. All changes remain
// smooth at the symmetry plane, eyelid rim and scalp boundary.
const sq=x=>x*x;
const smooth=k=>k<=0?0:k>=1?1:k*k*(3-2*k);
const g=(x,y)=>Math.exp(-x*x-y*y);
export function sculpt(p,v){
 const X=p.x*1000,y=p.y*1000,z=p.z*1000,x=Math.abs(X),side=X*.021;
 const front=smooth((z+15)/62);
 const jaw=g((x-47)/25,(y-1551)/30)*smooth((z+33)/50);
 const malar=g((x-52)/24,(y-1604)/21)*front;
 const hollow=g((x-51)/19,(y-1575)/24)*front;
 const chin=g(x/29,(y-1534)/16)*front;
 const ridge=g((x-31)/19,(y-1654)/9)*front;
 const mouth=g(x/30,(y-1571)/12)*front;
 const nose=g(x/12,(y-1596)/16)*front;
 const bridge=g(x/9,(y-1612)/17)*front;
 const half=g((X+22)/15,(y-1573)/10)*front;
 const cupid=g((x-9)/15,(y-1576)/6)*front;
 const upper=smooth((y-1622)/85);
 const dx=side*(-.39*jaw+.79*malar-.86*hollow-.52*chin+.31*ridge+2.6*mouth-1.23*nose+2.1*upper)-.97*half-.78*nose+.51*bridge;
 const dy=.96*malar+.72*chin+(.96*side-1.28)*ridge+.89*cupid+1.65*half+.76*nose;
 const dz=2.1*chin-.84*hollow+.81*malar+1.55*ridge+1.27*nose+.71*bridge+.68*mouth-.8*half;
 return v.set((X+dx)*.001,(y+dy)*.001,(z+dz)*.001)
}

export function earring(light){
  const g=new Group(),material=new ShaderMaterial({name:'Hammered hoops',uniforms:light.uniforms,defines:light.defines,vertexShader:`
    varying vec3 posW,nrmW;varying vec2 mapUV;
    void main(){mapUV=uv;posW=(modelMatrix*vec4(position,1.)).xyz;nrmW=normalize(vec3(vec4(normalMatrix*normal,0.)*viewMatrix));
    gl_Position=projectionMatrix*viewMatrix*vec4(posW,1.);}`,fragmentShader:light.header+`
    void main(){
      vec3 N=normalize(nrmW),V=normalize(cameraPosition-posW),R=reflect(-V,N);
      float strips=smoothstep(.87,.98,abs(R.x))+.28*smoothstep(.77,1.,R.y);
      vec3 light=mainLux*(.041+.85*strips+2.7*pow(max(.0,dot(R,mainDir)),18.))+.18*indirect(R);
      light+=edgeLux*max(.0,dot(N,edgeDir))*.55;
      gl_FragColor=vec4(vec3(.83,.46,.154)*light,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`});
  const ring=new Mesh(new TorusGeometry(.0092,.00115,10,48),material);
  ring.position.set(-.0805,1.5774,-.0316);ring.rotation.y=.825;
  const stud=new Mesh(new SphereGeometry(.00205,18,14),material);
  stud.position.set(-.0797,1.5865,-.0295);
  g.add(ring,stud);return g
}

// Pigment in the base UV layout stays attached during each facial pose.
export const complexion=`
  vec2 zone=(mapUV-vec2(.5,.464))*vec2(4.5,12.6);
  float mask=1.-smoothstep(.59,1.04,dot(zone,zone));
  vec2 cell=mapUV*vec2(191.,207.);
  cell+=.759*sin(mapUV.yx*199.+sin(mapUV*85.));
  ${pigmentGLSL}
  dye*=1.-vec3(.245,.39,.42)*mask*pigment;
  vec2 c=(mapUV-vec2(.5,.572))*vec2(15.,26.);
  float lip=1.-smoothstep(.32,1.,dot(c,c));
  dye*=mix(vec3(1.),vec3(1.05,.655,.709),lip);
  dye*=mix(vec3(1.),vec3(1.065,.97,.95),mask);
  rough=mix(rough,.325,lip*.79);
  float mark=length((mapUV-vec2(.397,.493))*vec2(.82,1.));
  dye*=1.-vec3(.58,.65,.59)*(1.-smoothstep(.0012,.0027,mark));
`;
