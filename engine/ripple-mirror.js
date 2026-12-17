import {Color,Matrix4,Mesh,PlaneGeometry,ShaderMaterial} from 'three';
import {PlanarReflection} from './planar.js';
import {CaptureClock} from './capture-cache.js';
import {noiseMap} from './lighting.js';

function water(uniforms){
  return new ShaderMaterial({
    uniforms,
    vertexShader:`
      uniform mat4 mirror;
      varying vec4 projected;
      varying vec3 worldPoint;
      void main(){
        vec4 p=modelMatrix*vec4(position,1.);
        projected=mirror*p;
        worldPoint=p.xyz;
        gl_Position=projectionMatrix*viewMatrix*p;
      }`,
    fragmentShader:`
      uniform sampler2D grain;
      uniform float time;
      float n(vec2 p){return texture2D(grain,p/256.).r;}
      uniform sampler2D picture;
      uniform vec3 deep;
      uniform float waves,reflection;
      varying vec4 projected;
      varying vec3 worldPoint;
      void main(){
        vec2 p=worldPoint.xz*vec2(1.7,7.);
        float d=distance(worldPoint,cameraPosition);
        vec2 flow=vec2(.31,-.76)*time;
        float a=n(.58*p+flow),b=n(p*2.7-flow*1.6),c=n(p*vec2(4.,12.)+flow*2.);
        vec3 col=deep*(1.+a*.5);
        if(reflection>0.){
          vec2 uv=projected.xy/max(.00001,projected.w)*.5+.5;
          float wobble=(a-.5)*.11+(b-.5)*.043+(c-.5)*.021;
          uv+=vec2(.28*(b-.5)*.071,wobble)*waves*min(1.4,14./max(.001,d));
          uv=clamp(uv,.002,.998);
          vec3 image=texture2D(picture,uv).rgb*.66;
          image+=.17*(texture2D(picture,uv+vec2(.003,.004)).rgb+texture2D(picture,uv-vec2(.003,.004)).rgb);
          float fresnel=pow(1.-clamp(normalize(cameraPosition-worldPoint).y,0.,1.),3.);
          col=mix(col,image,reflection*(.74+.26*fresnel));
        }
        col+=vec3(.17,.4,.48)*pow(max(0.,.36*a+.47*b+.17*c),13.)*waves;
        gl_FragColor=vec4(col,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
}

// One horizontal surface. View changes bypass the scene refresh cadence.
// No reflection allocates no offscreen attachments.
export class RippleMirror{
  constructor({level=0,extent=650,edge=382,hz=1/.085,waves=.5,reflection=.65,
    color='#092836',grain,seed=421}={}){
    if(![level,extent,waves,reflection].every(Number.isFinite)||extent<=0||waves<0||
       reflection<0||reflection>1||!Number.isInteger(edge)||edge<8||edge>4096)
      throw RangeError('Bad water dimensions, wave strength or reflection');
    if(grain!=null&&!grain.isTexture)throw TypeError('Expected a noise texture');
    this.clock=new CaptureClock(hz);this.edge=edge;this.power=reflection;
    this.disposed=false;this.ownsGrain=grain==null;
    const mirror=this.mirror=reflection?new PlanarReflection({point:[0,level,0],width:1,height:1,mips:false}):null;
    const cells=this.uniforms={grain:{value:grain??noiseMap(256,seed)},time:{value:0},
      mirror:{value:mirror?.vp??new Matrix4()},picture:mirror?.uniforms.planarView??{value:null},
      waves:{value:waves},reflection:{value:0},deep:{value:new Color(color)}};
    const mesh=this.mesh=new Mesh(new PlaneGeometry(extent,extent),water(cells));
    mesh.rotation.x=-Math.PI*.5;mesh.position.y=level;
    mirror?.exclude(mesh)
  }
  get bytes(){return this.disposed?0:(this.mirror?.bytes??0)+(this.ownsGrain?65536:0)}
  invalidate(){this.mirror?.invalidate();this.clock.reset();this.uniforms.reflection.value=0}
  update(renderer,scene,camera,seconds,animated=true){
    if(!Number.isFinite(seconds))throw RangeError('Expected finite seconds');
    if(this.disposed)return false;
    this.uniforms.time.value=seconds;
    const mirror=this.mirror,clock=this.clock;
    if(!mirror||!this.mesh.visible){this.invalidate();return false}
    camera.updateWorldMatrix(true,false);
    if(!mirror.changed(camera,mirror.lastEpoch)&&seconds>=clock.last&&
       (!animated||!clock.due(seconds,camera)))return false;
    const p=camera.projectionMatrix.elements;
    const aspect=Math.max(.4,Math.min(3,Math.abs(p[5]/p[0])));
    mirror.setSize(Math.round(this.edge*Math.min(1,aspect)),Math.round(this.edge/Math.max(1,aspect)));
    this.uniforms.reflection.value=0;
    if(!mirror.capture(renderer,scene,camera,clock.epoch+1))return false;
    this.uniforms.reflection.value=this.power;clock.mark(seconds,camera);
    return true
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.mesh.removeFromParent();this.mesh.geometry.dispose();this.mesh.material.dispose();
    this.mirror?.dispose();if(this.ownsGrain)this.uniforms.grain.value.dispose()
  }
}
