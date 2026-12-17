import {Vector3,Vector4} from 'three'
import {studioBackdrop} from '../engine/studio-light.js'
import {bokehPlate} from '../engine/bokeh-plate.js'
import {random} from '../engine/math.js'

// A view through the far panes of the station. Rasterize the distant sources
// into an overscanned plate once. A depth-dependent disc with a bright lip
// stands in for each defocused lamp. The near window, reflections, passing
// windows and movement of the camera relative to the glass are live.
function city({context:c,soft,lamp}){
  const rnd=random(27041)
  const sky=c.createLinearGradient(0,0,0,1)
  for(const [t,col] of [[0,'#1b3341'],[.32,'#39616b'],[.54,'#69929b'],[.81,'#142d37'],[1,'#0e1a20']])sky.addColorStop(t,col)
  c.fillStyle=sky
  c.fillRect(0,0,3,1)
  for(let i=0;i<80;i++){
    const x=rnd()*3,w=.05+rnd()*.21
    const top=.29+rnd()*.42
    soft(x,.87,w,1.21*(.87-top),[2,11,21],.74)
  }
  for(const x of [.41,1.08,1.82,2.38,2.66])soft(x,.45,.12+rnd()*.16,.92,[6,20,29],.74)
  soft(1.63,.19,.56,.52,[5,24,31],.86)
  soft(1.08,.14,.56,.6,[235,139,71],.29)
  const hot=[255,145,51],pale=[255,216,157],white=[191,222,247],red=[253,73,28]
  for(let i=0;i<71;i++){
    const x=.1+2.8*rnd(),y=.48+.18*rnd()
    lamp(x,y,.007+.027*rnd(),[hot,pale,white,red][rnd()*4|0],.07+.45*Math.pow(rnd(),2))
  }
  // Strongest lights belong to a few specific rows and reflected pairs.
  for(let i=0;i<7;i++){
    const n=i/6,r=(.071-.029*n)*(.64+.41*rnd())
    if(i!==2)lamp(.57+.59*n,.18+.205*n,r,i%3?hot:pale,.31+.45*rnd())
    if(i%3)lamp(2.39-.47*n,.116+.245*n,r*.68,i%3?white:pale,.62-.26*n)
  }
  lamp(.905,.56,.049,hot,1.11)
  lamp(.97,.564,.05,pale,.82)
  lamp(2.01,.638,.059,red,.77)
  lamp(2.101,.641,.055,hot,.6)
  lamp(1.892,.512,.036,pale,.85)
  lamp(2.27,.494,.071,white,.43)
}

export function stationWindow(low,stage){
  const plate=stage.own(bokehPlate(city,{height:low?244:364,name:'Station windows at dusk',
    reflect:(x,y)=>y>.44 ? .5*y+.52 : null}))
  const uniforms={plate:{value:plate},theme:{value:new Vector3(1,0,0)},view:{value:new Vector4()},passing:{value:new Vector4()}}
  const back=studioBackdrop(stage,{
    name:'Distant platform',uniforms,
    vertexShader:`
      varying vec2 uv0;
      void main(){
        gl_Position=vec4(position.xy,.99999,1.);
        uv0=uv-.5;
      }`,
    fragmentShader:`
      varying vec2 uv0;
      uniform sampler2D plate;
      uniform vec3 theme;
      uniform vec4 view,passing;
      void main(){
        vec2 p=uv0*view.xy;
        vec2 bp=p+view.zw;
        vec2 st=bp*vec2(.33333,1.)+.5;
        vec3 scene=texture2D(plate,st).rgb;
        // Station pillars behind the glass and a nearer window frame.
        float pole=bp.x-.042*bp.y;
        float frame=p.x+.055*p.y+view.z*2.35;
        float cut=1.-.86*(1.-smoothstep(.028,.114,abs(frame+.72)));
        cut*=1.-.67*(1.-smoothstep(.017,.068,abs(pole-.658)));
        float rail=1.-.8*(1.-smoothstep(.03,.13,abs(p.y+.29)));
        float fog=exp(-3.9*dot(bp-vec2(-.28,.19),bp-vec2(-.28,.19)));
        float dusk=dot(scene,vec3(.19,.62,.19));
        vec3 gain=theme.x*vec3(.59,.68,.78)+theme.y*vec3(1.43,.93,.67)+theme.z*vec3(.49,.59,1.49);
        vec3 wash=theme.x*vec3(.062,.035,.017)+theme.y*vec3(.24,.062,.024)+theme.z*vec3(.014,.014,.052);
        scene=scene*gain+theme.y*dusk*vec3(.84,.24,.1);
        scene+=theme.z*vec3(.17,.007,.023)*smoothstep(.1,.73,bp.x);
        // A train pulls past the windows. Its direction agrees with the
        // lighting cue, from the left wing of the set to the right.
        float trainX=pole-passing.x;
        float slice=smoothstep(-1.3,-.74,trainX)*(1.-smoothstep(.04,.5,trainX));
        float window=1.-smoothstep(.15,.43,abs(fract(trainX*4.)-.5));
        float level=(1.-smoothstep(.055,.185,abs(bp.y+.002)));
        vec3 lane=vec3(.58,.235,.085)*window*level;
        lane+=vec3(.93,.43,.12)*exp(-17.*trainX*trainX-31.*bp.y*bp.y);
        scene=mix(scene,scene*.23+lane,slice*.45*passing.y);
        vec3 color=scene*cut*rail+fog*wash*(.28+passing.z*.59);
        color*=.96-.47*dot(uv0,uv0)-.31*smoothstep(.15,.49,abs(uv0.y));
        gl_FragColor=vec4(color,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        float d=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
        gl_FragColor.rgb+=(d-.5)/192.;
      }`
  })
  back.renderOrder=90
  back.frame=(aspect,angle,tilt,zoom,t,age,strength)=>{
    const field=Math.min(1,2.58/aspect)*(.79+.16*Math.min(1,zoom/.75))
    const narrow=Math.max(0,Math.min(1,(1.18-aspect)/.51))
    const offset=.134*Math.sin(angle+.29)+.009*Math.sin(t*.38)+.243*narrow
    uniforms.view.value.set(field*aspect,field,offset,.078*Math.sin(tilt-.057))
    uniforms.passing.value.set(-1.35+age*1.13,age>=0&&age<3.33?1:0,strength,0)
  }
  return back
}
