import {studioBackdrop} from '../engine/studio-light.js';
import {outputGLSL} from '../engine/lighting.js';
import {materialPreview} from '../engine/material-preview.js';

export function finish(proxy,comparison,channel){
  return {
    ...materialPreview({proxy,comparison,channel}),
    shade:`
      float rim=max(dot(N,vec3(.731,.34,-.59)),0.);
      vec3 edge=(base*(1.-metal)+vec3(.022))*vec3(.67,.92,1.19)*rim*ao;
      color=(color-direct+edge)*visibility.x+direct*visibility.y;
      color*=.18+.82*smoothstep(-.025,.29,P.y);
    `
  }
}

// A deformable analytic shadow on a finely subdivided screen plane. This keeps
// the sample and studio at two draws, including the moving window light.
export function cyclorama(stage,light,proxy,formId,yaw,low){
  const back=studioBackdrop(stage,{name:'Sample floor',segments:[low?84:132,low?54:84],
    uniforms:{
      eye:{value:stage.camera.matrixWorld},invP:{value:stage.camera.projectionMatrixInverse},
      key:light.uniforms.saltSun,axis:{value:[Math.cos(yaw),-Math.sin(yaw)]},formId,...proxy.uniforms
    },
    vertexShader:proxy.header+`
      uniform int formId;
      uniform mat4 eye,invP;
      uniform vec3 key;
      varying vec2 st;
      varying vec3 ray,occ;
      void main(){
        st=uv;
        gl_Position=vec4(position.xy,1.,1.);
        ray=mat3(eye)*(invP*gl_Position).xyz;
        vec2 p=cameraPosition.xz+ray.xz*(cameraPosition.y/max(-ray.y,.018));
        vec3 L=normalize(vec3(key.x,max(key.y,.28),key.z));
        occ=vec3(1.);
        if(formId==2&&dot(p,p)<24.){
          occ=tubeLight(vec3(p.x,0.,p.y),vec3(0.,1.,0.),L);
        }
      }
    `,
    fragmentShader:`
      varying vec2 st;
      varying vec3 ray,occ;
      uniform vec3 key;
      uniform vec2 axis;
      uniform int formId;
      float sq(float x){return x*x;}
      float grain(vec2 xy){return fract(52.982*fract(dot(xy,vec2(.06711,.00584))))-.5;}
      float beam(float d,float w,float blur){return 1.-smoothstep(w-blur,w+blur,abs(d));}
      void main(){
        vec2 p=cameraPosition.xz+ray.xz*(cameraPosition.y/max(-ray.y,.018));
        vec3 L=normalize(vec3(key.x,max(key.y,.28),key.z));
        float contact,shadow;
        if(formId==0){
          vec3 q=vec3(-p.x,1.,-p.y);
          float t=max(dot(q,L),0.);
          float edge=length(q-L*t);
          float w=.035+.39*t;
          shadow=1.-smoothstep(1.-w,1.+w,edge);
          float r=dot(p,p);
          contact=.97*exp(-r*4.6)+.28*exp(-r*1.2);
        }else if(formId==1){
          vec2 n=vec2(-axis.y,axis.x);
          float d=dot(L.xz,n),z=dot(p,n);
          float t=-z*sign(d)/max(.02,abs(d));
          float edge=max(abs(dot(p+t*L.xz,axis)),abs(t*L.y-1.));
          float w=.022+.23*abs(t);
          shadow=(1.-smoothstep(1.-w,1.+w,edge))*smoothstep(-.065,.01,t);
          vec2 dist=max(abs(vec2(dot(p,axis),z))-vec2(.93,.02),vec2(0.));
          contact=.72*exp(-55.*dot(dist,dist))+.22*exp(-5.*dot(dist,dist));
        }else{
          shadow=1.-occ.y;
          contact=.46*(1.-occ.x)*exp(-.15*dot(p,p))+.81*exp(-14.*max(.0,occ.z));
        }
        // Diffused shafts through a narrow opening, a pool of warm key light
        // and a long cool wash from the opposite side of the studio.
        float d=st.x-.59+.48*(st.y-.5)+.19*key.x;
        float shaft=beam(d,.18,.18)+.43*beam(d-.25,.02,.08);
        float fill=exp(-sq((st.x-.77)*2.1)-sq((st.y-.41)*2.7));
        vec3 wall=vec3(.014,.019,.023)+vec3(.052,.085,.112)*fill;
        wall+=vec3(.09,.076,.059)*shaft*(.25+.75*fill);
        float floorMask=smoothstep(-5.4,-.08,p.y);
        float keyWidth=sq(.39*(p.x+.72*p.y-.75*L.x))+sq(.51*(p.y+.15));
        float spot=exp(-keyWidth);
        float grainy=grain(gl_FragCoord.xy)+.55*grain(floor(gl_FragCoord.xy*.55));
        vec3 floorLight=vec3(.238,.20,.149)*(.64+.36*L.y)*spot;
        floorLight+=vec3(.055,.078,.115)*exp(-.24*dot(p-vec2(2.,-.3),p-vec2(2.,-.3)));
        vec3 ground=(wall*.40+floorLight*(1.-.81*shadow))*(1.+grainy*.072);
        ground*=1.-clamp(contact,0.,.97);
        vec3 c=mix(wall,ground,floorMask);
        c*=.21+.79*smoothstep(-.02,.216,st.y);
        c*=1.-.48*smoothstep(.22,.71,length(st-.5));
        gl_FragColor=vec4(c,1.);
        `+outputGLSL+`
        gl_FragColor.rgb+=grainy/175.;
      }
    `
  });
  stage.scene.add(back)
}
