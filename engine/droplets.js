import {
  BufferGeometry, Camera, DataTexture, Float32BufferAttribute, Mesh,
  NearestFilter, ShaderMaterial, Vector4
} from 'three';
import {TAU,clamp,lerp,random,smooth} from './math.js';

// Each occupied tile stores a small analytical shape, not a shaded pixel.
// Local coordinates are reconstructed at output resolution, so the narrow
// specular rim can stay sharp with a 256 x 144 lookup field at 1080p.
const lensShader=`
uniform sampler2D saltDropField;
uniform vec4 saltDropGrid,saltDropAxes,saltDropView;
vec4 saltDroplets(vec2 screenUV){
  const vec4 dry=vec4(0.,0.,1.,0.);
  if(saltDropGrid.w<=0.)return dry;
  vec2 grid=saltDropGrid.xy;
  vec2 cell=clamp(screenUV*grid,vec2(0.),grid-.0001);
  // Keep the address and fractional position on the same side of each
  // boundary, even when a pixel centre lands exactly on a tile edge.
  vec4 entry=floor(texelFetch(saltDropField,ivec2(cell),0)*255.+.5);
  if(entry.w<.5)return dry;
  vec2 local=fract(cell)-.5;
  vec2 stored=(entry.xy-128.)/127.;
  vec2 aspect=vec2(saltDropGrid.z,1.);
  vec2 centre=(screenUV-.5)/aspect;
  float outer=smoothstep(.008,.20,dot(centre,centre));
  float power=saltDropGrid.w*mix(1.-saltDropView.y,1.,outer);
  vec2 fall=saltDropAxes.xy,light=saltDropAxes.zw;
  float glint=saltDropView.z;
  if(entry.w<127.5){
    // A drying streak is a signed distance to the closest short segment.
    float d=(entry.z-128.)/58.+dot(stored,local);
    float wet=entry.w/127.,width=.10+.43*wet;
    float weight=1.-smoothstep(.15*width,width+saltDropView.x,abs(d));
    float film=wet*wet*weight*power;
    vec2 normal=stored*clamp(d/width,-1.,1.);
    float edgeLight=dot(normal,light);
    return vec4(-normal*aspect*.008*film,1.-.19*film,
      (.018+.205*max(0.,edgeLight))*film*glint);
  }
  float radius=entry.z/32.;
  float precisionScale=floor(125./(1.4*radius+.84));
  vec2 q=((entry.xy-128.)/precisionScale+local)/max(radius,.05);
  // A larger moving drop develops a narrow tail opposite the fall direction.
  float stretch=smoothstep(.72,2.1,radius)*saltDropView.w;
  float along=clamp(dot(q,fall),-1.6,1.6);
  q-=fall*along*stretch*.19;
  q*=1.-.062*along*stretch;
  float r2=dot(q,q);
  float aa=clamp(1.16*saltDropView.x/max(.15,radius),.026,.68);
  float mask=1.-smoothstep(1.-aa,1.+aa,r2);
  if(mask<=.0001)return dry;
  float wet=clamp((entry.w-128.)/127.,0.,1.)*mask*power;
  float z=sqrt(max(0.,1.-r2));
  float lip=1.-z;
  float rim=lip*lip;
  vec2 shift=-q*aspect*((.37+1.12*lip)*radius/grid.y);
  float shade=.96+.025*z-.39*rim-.265*smoothstep(.49,.94,r2)-.075*dot(q,light);
  vec2 hit=q-light*.58;
  float glintSize=1./(1.+24.*aa*aa);
  float slope=dot(hit,light);
  float sparkle=exp2(-63.*glintSize*(dot(hit,hit)+.72*slope*slope))*glintSize;
  float arc=max(0.,dot(q,light));
  float reflected=.61*rim*arc*arc+.10*max(0.,-dot(q,light))*lip;
  return vec4(shift*wet,mix(1.,shade,wet),(1.6*sparkle+reflected)*wet*glint);
}
`;

function standalone(uniforms){
  const material=new ShaderMaterial({
    name:'Wet lens',depthTest:false,depthWrite:false,
    uniforms:{...uniforms,saltDropScene:{value:null}},
    vertexShader:`
      varying vec2 vUV;
      void main(){vUV=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}
    `,
    fragmentShader:lensShader+`
      uniform sampler2D saltDropScene;
      varying vec2 vUV;
      void main(){
        vec4 glass=saltDroplets(vUV);
        vec4 scene=texture2D(saltDropScene,clamp(vUV+glass.xy,vec2(0.),vec2(1.)));
        gl_FragColor=vec4(scene.rgb*glass.z+vec3(glass.w),scene.a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
  const mesh=new Mesh(geometry,material);
  mesh.frustumCulled=false;mesh.matrixAutoUpdate=false;
  return {mesh,camera:new Camera(),material,geometry}
}
const unit=x=>Number.isFinite(x)&&x>=0&&x<=1;
const initialWetAge=.035;
const vector=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y);
const still={x:0,y:0},sky={x:-.53,y:.85};
const checkImage=(width,height)=>{
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1||
    !Number.isFinite(width/height))throw RangeError('Invalid lens image dimensions')
};
const encode=x=>clamp(Math.round(128+127*x),1,255);
const sq=x=>x*x;
const radiusCode=(r,h)=>Math.max(2,Math.round(r*h*32));
const opacityCode=(r,age)=>128+Math.round(127*smooth(.0008,.0027,r)*smooth(0,.091,age));


// Trails keep the signed line distance and its local gradient. A compact CPU
// backing store lets the larger beads move over the film without erasing it.
class DropField {
  constructor(w,h){
    this.width=w;this.height=h;
    this.trail=new Uint8Array(w*h*4);
    this.data=new Uint8Array(w*h*4);
    this.cells=0;this.fade=0;
    this.live=new Uint16Array(Math.min(w*h,2048));
    this.texture=new DataTexture(this.data,w,h);
    this.texture.name='Wet lens tiles';
    this.texture.magFilter=this.texture.minFilter=NearestFilter;
    this.texture.generateMipmaps=false
  }
  age(dt){
    if(!this.cells)return;
    const a=this.trail;
    this.fade+=dt*58;
    const n=Math.floor(this.fade);
    if(!n)return;
    this.fade-=n;
    const live=this.live,scan=this.cells>live.length;
    const end=scan?a.length/4:this.cells;
    let count=0;
    for(let j=0;j<end;j++){
      const index=scan?j:live[j],i=4*index+3;
      if(a[i]<=n){a[i]=0;continue}
      a[i]-=n;
      if(count<live.length)live[count]=index;
      count++
    }
    this.cells=count
  }
  trace(u,v,endU,endV,energy){
    const w=this.width,h=this.height,a=this.trail;
    const x0=u*w,y0=v*h,x1=endU*w,y1=endV*h;
    const dx=x1-x0,dy=y1-y0,len=Math.hypot(dx,dy);
    if(len<.0001)return;
    const nx=-dy/len,ny=dx/len;
    const radius=.10+.43*energy+.81;
    const lowX=Math.max(0,Math.floor(Math.min(x0,x1)-radius)),highX=Math.min(w-1,Math.floor(Math.max(x0,x1)+radius));
    const lowY=Math.max(0,Math.floor(Math.min(y0,y1)-radius)),highY=Math.min(h-1,Math.floor(Math.max(y0,y1)+radius));
    const amount=Math.round(127*energy);
    for(let y=lowY;y<=highY;y++)for(let x=lowX;x<=highX;x++){
      const px=x+.5-x0,py=y+.5-y0,t=(px*dx+py*dy)/(len*len);
      let d=px*nx+py*ny,gx=nx,gy=ny;
      if(t<0||t>1){
        const ax=px-(t>1?dx:0),ay=py-(t>1?dy:0);
        d=Math.hypot(ax,ay);
        if(d>1e-6){gx=ax/d;gy=ay/d}
      }
      if(Math.abs(d)>radius)continue;
      const i=(x+y*w)*4,prior=a[i+3];
      if(prior&&Math.abs(a[i+2]-128)/58-.002*prior<Math.abs(d)-.002*amount)continue;
      if(!prior){
        if(this.cells<this.live.length)this.live[this.cells]=i>>2;
        this.cells++
      }
      a[i]=encode(gx);a[i+1]=encode(gy);
      a[i+2]=Math.round(128+d*58);a[i+3]=amount
    }
  }
  draw(bead){
    const w=this.width,h=this.height,x0=bead.u*w,y0=bead.v*h,a=this.data;
    const radius=radiusCode(bead.r,h);
    const range=1.4*radius/32+.84;
    // An integral number of substeps per cell ensures that adjacent cells
    // reconstruct exactly the same centre for a single large bead.
    const scale=Math.floor(125/range);
    const xMin=Math.max(0,Math.floor(x0-range)),xMax=Math.min(w-1,Math.floor(x0+range));
    const yMin=Math.max(0,Math.floor(y0-range)),yMax=Math.min(h-1,Math.floor(y0+range));
    const opacity=opacityCode(bead.r,bead.age);
    if(opacity===128)return;
    for(let y=yMin;y<=yMax;y++)for(let x=xMin;x<=xMax;x++){
      const dx=(x+.5-x0)/range,dy=(y+.5-y0)/range,d=dx*dx+dy*dy;
      if(d>1)continue;
      const i=(x+y*w)*4;
      if(a[i+3]>127&&sq(a[i]-128)+sq(a[i+1]-128)<=d*125*125)continue;
      a[i]=Math.round(128+(x+.5-x0)*scale);a[i+1]=Math.round(128+(y+.5-y0)*scale);
      a[i+2]=radius;a[i+3]=opacity
    }
  }
  bake(beads,n){
    this.data.set(this.trail);
    for(let i=0;i<n;i++)this.draw(beads[i]);
    this.texture.needsUpdate=true
  }
  dispose(){this.texture.dispose()}
}

// Coordinates are bottom-left UV. Velocities and radii use fractions of the
// image height. Cubic radius is the conserved quantity during bead coalescence.
export class Droplets {
  constructor({seed=43,low=false,capacity=low?72:144,centerProtection=.96,strength=1,glint=1,
    width=1920,height=1080}={}){
    checkImage(width,height);
    if(!Number.isInteger(seed)||!Number.isInteger(capacity)||capacity<1||capacity>384||
      !unit(centerProtection)||!unit(strength)||!Number.isFinite(glint)||glint<0||glint>4)
      throw RangeError('Invalid lens droplets');
    this.capacity=capacity;this.resolution=low?104:144;this.rng=random(seed);
    this.rainLimit=capacity-Math.min(27,Math.floor(.2*capacity));
    this.strength=strength;this.glsl=lensShader;
    this.uniforms={
      saltDropField:{value:null},
      saltDropGrid:{value:new Vector4(1,1,height/width,0)},
      saltDropAxes:{value:new Vector4(0,-1,sky.x,sky.y)},
      saltDropView:{value:new Vector4(0,centerProtection,glint,1)}
    };
    this.buckets=new Int16Array(64*12);this.links=new Int16Array(capacity);
    this.pool=Array.from({length:capacity},()=>({u:0,v:0,vx:0,vy:0,r:0,age:0,pin:0,phase:0}));
    this.count=0;this.active=false;this.disposed=false;this.dirty=false;
    this.merges=0;this.arrivals=0;this.departures=0;this.droppedTime=0;
    this.standaloneDraws=0;this.uploadBytes=0;
    this.field=null;this.pass=null;this.dryTime=0;this.budget=.73;
    this.resize(width,height)
  }
  resize(width,height){
    if(this.disposed)return this;
    checkImage(width,height);
    this.width=width;this.height=height;this.aspect=width/height;
    const n=this.resolution;
    const w=clamp(Math.round(n*this.aspect),8,2*n),h=clamp(Math.round(w/this.aspect),8,n);
    if(this.field&&(w!==this.gridW||h!==this.gridH))this._releaseField();
    this.gridW=w;this.gridH=h;
    const grid=this.uniforms.saltDropGrid.value;
    grid.x=w;grid.y=h;grid.z=1/this.aspect;
    this.uniforms.saltDropView.value.x=h/height;
    return this
  }
  _releaseField(){
    this.field?.dispose();this.field=null;
    this.uniforms.saltDropField.value=null;
    this.uniforms.saltDropGrid.value.w=0;
    this.active=false;this.uploadBytes=0;this.dirty=true
  }
  _append(u,v,r,vx,vy){
    if(this.count>=this.capacity||!unit(u)||!unit(v))return false;
    const b=this.pool[this.count++];
    b.u=u;b.v=v;b.r=r;b.vx=vx;b.vy=vy;b.age=initialWetAge;
    b.pin=.0054+.0038*this.rng();b.phase=TAU*this.rng();
    this.arrivals++;this.dirty=true;this.dryTime=0;
    return true
  }
  deposit(u,v,radius=.006,velocity=still){
    if(this.disposed)return false;
    if(!unit(u)||!unit(v)||!Number.isFinite(radius)||radius<.001||radius>.04||!vector(velocity))
      throw RangeError('Invalid droplet deposit');
    return this._append(u,v,radius,clamp(velocity.x,-1,1),clamp(velocity.y,-1,1))
  }
  splash(u=.5,v=.5,amount=1){
    if(this.disposed)return 0;
    if(!unit(u)||!unit(v)||!Number.isFinite(amount)||amount<0||amount>2)throw RangeError('Invalid lens splash');
    const before=this.count,n=Math.ceil(27*amount),rand=this.rng;
    for(let i=0;i<n&&this.count<this.capacity;i++){
      const phi=TAU*rand(),x=Math.cos(phi),y=Math.sin(phi),r=Math.sqrt(rand())*(.14+.24*amount);
      const impulse=.035+.27*rand(),size=.0027+.012*rand()**3;
      this._append(u+x*r/this.aspect,v+y*r,size,x*impulse,y*impulse)
    }
    return this.count-before
  }
  sample(index,out={}){
    if(!Number.isInteger(index)||index<0||index>=this.count)return null;
    const b=this.pool[index];
    out.u=b.u;out.v=b.v;out.radius=b.r;out.vx=b.vx;out.vy=b.vy;out.age=b.age-initialWetAge;
    return out
  }
  _remove(i){
    const b=this.pool[i];this.count--;this.dirty=true;
    this.pool[i]=this.pool[this.count];this.pool[this.count]=b
  }
  _merge(){
    if(this.count<2)return;
    const pool=this.pool,aspect=this.aspect,links=this.links,cells=this.buckets;
    // At most .04 image heights per radius. The cells cover at least a
    // diameter, so a candidate only needs the nine adjacent buckets.
    const cols=clamp(Math.floor(aspect/.08),1,64),rows=12;
    cells.fill(-1,0,cols*rows);
    for(let i=0;i<this.count;){
      const p=pool[i],cx=clamp(Math.floor(p.u*cols),0,cols-1),cy=clamp(Math.floor(p.v*rows),0,rows-1);
      const x0=Math.max(0,cx-1),x1=Math.min(cols-1,cx+1);
      const y0=Math.max(0,cy-1),y1=Math.min(rows-1,cy+1);
      let merged=false;
      search:for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
        const key=y*cols+x;
        let prev=-1;
        for(let j=cells[key];j>=0;prev=j,j=links[j]){
          const q=pool[j],dx=(p.u-q.u)*aspect,dy=p.v-q.v,r=p.r+q.r;
          if(dx*dx+dy*dy>=r*r)continue;
          const m=p.r**3,n=q.r**3,t=m/(m+n);
          q.u=lerp(q.u,p.u,t);q.v=lerp(q.v,p.v,t);
          q.vx=lerp(q.vx,p.vx,t);q.vy=lerp(q.vy,p.vy,t);
          q.pin=lerp(q.pin,p.pin,t);q.age=Math.max(p.age,q.age);
          q.r=Math.min(.04,Math.cbrt(m+n));
          const newKey=clamp(Math.floor(q.v*rows),0,rows-1)*cols+clamp(Math.floor(q.u*cols),0,cols-1);
          if(newKey!==key){
            if(prev<0)cells[key]=links[j];else links[prev]=links[j];
            links[j]=cells[newKey];cells[newKey]=j
          }
          this._remove(i);this.merges++;merged=true;break search
        }
      }
      if(!merged){
        const index=cy*cols+cx;
        links[i]=cells[index];cells[index]=i;i++
      }
    }
  }
  _rain(h,rain){
    const rand=this.rng;
    this.budget+=h*rain*(.59+.41*rain)*this.capacity*.73;
    while(this.budget>=1){
      this.budget-=.58+.84*rand();
      if(this.count>=this.rainLimit){this.budget=0;break}
      let u,v;
      for(let j=0;j<4;j++){
        u=rand();v=rand();
        const d2=sq((u-.5)*this.aspect)+sq(v-.5);
        if(rand()<.15+.85*smooth(.018,.19,d2))break
      }
      const size=.0027+.0042*rand()**2+.009*rand()**8;
      this._append(u,v,size,(rand()-.5)*.041,-.058*rand())
    }
  }
  _step(h,rain,gx,gy,g){
    this.field.age(h);
    if(rain>0){this._rain(h,rain);this.dryTime=0}
    else this.dryTime+=h;
    const evaporation=(.0000014+.0000057*(1-rain))*h;
    for(let i=this.count-1;i>=0;i--){
      const b=this.pool[i],oldRadius=b.r,oldAge=b.age;
      b.r=Math.sqrt(Math.max(0,b.r*b.r-evaporation));b.age+=h;
      if(b.r<.00087){this._remove(i);this.departures++;continue}
      const u=b.u,v=b.v;
      // Surface tension grows with the contact line. Weight grows with volume.
      // Moving water has a lower release threshold than a pinned, quiet bead.
      const running=b.vx*b.vx+b.vy*b.vy>.0036;
      const pin=sq(b.pin/b.r)*(running ? .76 : 1);
      const drive=g>pin?1-pin/g:0;
      const speed=(.26+.32*smooth(.006,.019,b.r))*drive;
      const sway=drive*.036*Math.sin(b.phase+b.age*6.2);
      const follow=1-Math.exp(-h*(drive>0?8.2:28));
      b.vx=lerp(b.vx,clamp(gx*speed-gy*sway,-.82,.82),follow);
      b.vy=lerp(b.vy,clamp(gy*speed+gx*sway,-.82,.82),follow);
      if(!drive&&Math.abs(b.vx)+Math.abs(b.vy)<.00001){b.vx=0;b.vy=0}
      b.u+=b.vx*h/this.aspect;b.v+=b.vy*h;
      if(h>0&&b.r>.0041){
        const motion=Math.hypot(b.vx,b.vy);
        if(motion>.048){
          const wet=.31+.55*smooth(.004,.016,b.r);
          this.field.trace(u,v,b.u,b.v,wet);
          b.r=Math.max(.001,b.r-motion*h*.0016)
        }
      }
      if(b.u< -b.r/this.aspect||b.u>1+b.r/this.aspect||b.v< -b.r||b.v>1+b.r){
        this._remove(i);this.departures++
      }
      // When only a few pinned beads remain, many evaporation steps map to
      // identical bytes. Reuse the GPU field on those frames.
      if(!this.dirty&&(u!==b.u||v!==b.v||
        radiusCode(oldRadius,this.gridH)!==radiusCode(b.r,this.gridH)||
        opacityCode(oldRadius,oldAge)!==opacityCode(b.r,b.age)))this.dirty=true;
    }
    this._merge()
  }
  update(dt,{rain=0,roll=0,acceleration=still,light=sky,width=this.width,height=this.height}={}){
    if(this.disposed)return this;
    if(!Number.isFinite(dt)||dt<0||!Number.isFinite(rain)||!Number.isFinite(roll)||
       !vector(acceleration)||!vector(light))throw RangeError('Invalid lens weather or camera motion');
    if(width!==this.width||height!==this.height)this.resize(width,height);
    rain=clamp(rain);this.uploadBytes=0;
    if(this.strength===0||(!rain&&!this.count&&!this.field?.cells))return this.clear();
    const span=Math.min(.2,dt),n=Math.max(1,Math.ceil(span*60-1e-8)),h=span/n;
    this.droppedTime+=dt-span;
    const gx=-Math.sin(roll)-clamp(acceleration.x,-3,3);
    const gy=-Math.cos(roll)-clamp(acceleration.y,-3,3);
    const g=Math.hypot(gx,gy),scale=g>1e-6?1/g:0;
    const norm=Math.hypot(light.x,light.y);
    this.uniforms.saltDropAxes.value.set(gx*scale,gy*scale,norm>0?light.x/norm:0,norm>0?light.y/norm:1);
    this.uniforms.saltDropView.value.w=clamp(g);
    const inflow=span*rain*(.59+.41*rain)*this.capacity*.73;
    if(!this.count&&!this.field?.cells&&rain>0&&this.budget+inflow<1){
      this._rain(span,rain);return this
    }
    if(!this.field){
      this.field=new DropField(this.gridW,this.gridH);
      this.uniforms.saltDropField.value=this.field.texture;this.dirty=true
    }
    if(this.field.cells&&span)this.dirty=true;
    for(let i=0;i<n;i++)this._step(h,rain,gx,gy,g);
    if((!this.count&&!this.field.cells)||this.dryTime>=8.75)return this.clear();
    this.active=true;
    this.uniforms.saltDropGrid.value.w=this.strength*(1-smooth(5.5,8.75,this.dryTime));
    if(this.dirty){
      this.field.bake(this.pool,this.count);
      this.uploadBytes=this.field.data.byteLength;this.dirty=false
    }
    return this
  }
  // Returns false without touching the renderer on dry frames. The caller can
  // then present its scene normally instead of allocating an intermediate pass.
  render(renderer,source,target=null){
    if(!this.active||this.disposed)return false;
    if(!source?.isTexture||target?.texture===source||target?.textures?.includes(source))
      throw TypeError('Expected a scene texture separate from the output');
    this.pass??=standalone(this.uniforms);
    const {mesh,camera,material}=this.pass;
    const previous=renderer.getRenderTarget(),auto=renderer.autoClear;
    const face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel();
    material.uniforms.saltDropScene.value=source;
    try{
      renderer.autoClear=false;renderer.setRenderTarget(target);renderer.render(mesh,camera);
      this.standaloneDraws++;return true
    }finally{
      material.uniforms.saltDropScene.value=null;
      renderer.autoClear=auto;renderer.setRenderTarget(previous,face,level)
    }
  }
  report(){
    let moving=0;
    for(let i=0;i<this.count;i++){
      const b=this.pool[i];if(b.vx*b.vx+b.vy*b.vy>.0036)moving++
    }
    const bytes=this.field?.data.byteLength??0;
    return {active:this.active,count:this.count,capacity:this.capacity,moving,arrivals:this.arrivals,
      merges:this.merges,departures:this.departures,trailCells:this.field?.cells??0,
      fieldWidth:this.field?.width??0,fieldHeight:this.field?.height??0,
      textureBytes:bytes,fieldBytes:2*bytes+(this.field?.live.byteLength??0),
      uploadBytes:this.uploadBytes,standaloneDraws:this.standaloneDraws,
      droppedTime:this.droppedTime}
  }
  clear(){
    this.departures+=this.count;this.count=0;this.budget=.73;this.dryTime=0;
    if(this.field)this._releaseField();
    return this
  }
  dispose(){
    if(this.disposed)return;
    this.clear();this.disposed=true;this.pool.length=0;this.buckets=this.links=null;
    this.pass?.geometry.dispose();this.pass?.material.dispose();this.pass=null
  }
}
