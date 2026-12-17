import {DoubleSide,ShaderMaterial} from 'three';
import {WakePool,wakeVertexGLSL} from '../engine/wake-pool.js';
import {clamp,lerp,random,smooth} from '../engine/math.js';

// The road owns permanent soil compression. A transient batch carries
// near-field tread, wake and impacts, even in the three shared rear mirrors.
// A = position and birth. B = velocity or next patch centre, then lifetime.
// C/D = linear colour and opacity plus flight parameters, or the two patch
// half-axes, negative strength and tread phase. Seeds live in particleBatch.
const vertex=wakeVertexGLSL+`
void main(){
  float t,life;
  if(!wakeAlive(t,life))return;
  if(trailC.w<0.)wakeRibbon(life,7.,clamp((trailB.w-2.)*.5,0.,1.),vec3(.012,.009,.007));
  else wakeSprite(t,life,trailD.x<1.5,trailD.x>4.5);
}`;
const fragment=`
varying vec4 vInk,vShape;
void main(){
  vec2 q=vShape.xy;
  float kind=vShape.z,alpha=vInk.a;
  vec3 colour=vInk.rgb;
  if(kind<-.5){
    // Worn twin grooves, alternating diagonal shoulder blocks. Integrate
    // subpixel detail away at grazing angles to prevent tread shimmer.
    float x=abs(q.x);
    float phase=q.y+.36*x+.25*step(0.,q.x);
    float aa=min(.25,.55*fwidth(q.y)+.015);
    float cut=smoothstep(.094-aa,.094+aa,abs(fract(phase)-.5));
    float rib=smoothstep(.025,.079,abs(x-.41));
    float wear=max(vShape.w,smoothstep(.17,.63,fwidth(q.y)));
    float imprint=mix(.25+.75*cut*rib,.78+.18*rib,wear);
    alpha*=imprint*(1.-smoothstep(.77,1.,x));
  }else if(kind<1.5){
    vec2 cell=fract(q*vec2(1.7,1.3)+vShape.w)-.5;
    float billow=dot(cell,cell);
    float h=max(0.,1.-dot(q,q));
    alpha*=h*h*(.77+.99*billow);
    colour*=.92+.19*q.y+.22*billow;
  }else if(kind>4.5){
    float bevel=max(abs(q.x+.34*q.y),abs(q.y-.24*q.x));
    alpha*=1.-smoothstep(.73,.88,bevel);
    colour*=q.x+.45*q.y>0.?1.6:.55;
  }else{
    float h=max(0.,1.-dot(q,q));
    alpha*=h*(1.7-.7*h);
    if(kind>3.5)colour*=.3+1.6*h*h;
    if(kind<2.5)colour*=.65+.95*smoothstep(-.55,.72,q.x+.45*q.y);
  }
  gl_FragColor=vec4(colour,clamp(alpha,0.,1.));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const DUST=0,MIST=1,DROP=2,GRIT=3,SPARK=4,SHARD=5;
const kinds=['dust','mist','drops','grit','sparks','shards'];
const {abs,min,max,sqrt,sin,cos}=Math;

function history(){
  return {touch:false,printing:false,phase:0,carry:0,x:0,y:0,z:0,ax:0,ay:0,az:0,rx:0,ry:0,rz:0}
}

// One ring, one draw, at most two contiguous GPU uploads after wrapping.
// No per-particle position updates on the CPU, and no active draw at rest.
export class RallyTrail{
  constructor({scene,lean=false,ground}){
    this.lean=lean;this.ground=ground;this.contacts=0;
    this.clock={value:0};
    const material=new ShaderMaterial({name:'Rally | tyre spray and tread',transparent:true,
      depthWrite:false,side:DoubleSide,forceSinglePass:true,
      vertexShader:vertex,fragmentShader:fragment,uniforms:{trailTime:this.clock}});
    this.pool=new WakePool({parent:scene,mode:'quads',material,ownMaterial:true,
      capacity:lean?384:768,seed:983,padding:18});
    this.mesh=this.pool.object;
    this.mesh.name='Rally | ground contacts';this.mesh.renderOrder=2;
    this.history=Array.from({length:4},history);
    this.reset()
  }

  reset(){
    if(this.disposed)return;
    for(const h of this.history){h.touch=h.printing=false;h.phase=h.carry=0}
    this.seed=random(9312);
    this.clock.value=this.hits=this.contacts=0;
    this.pool.reset()
  }

  _wheel(p,w,i,dt,time){
    const h=this.history[i];
    if(!w?.grounded){
      h.touch=h.printing=false;h.carry=0;return
    }
    this.contacts++;
    const wet=clamp(w.wetness??this.ground?.wetness??0);
    const film=clamp((w.water??0)*200),soft=clamp(w.softness??0),loose=clamp(w.loose??0);
    const skid=clamp(w.skid??0),load=clamp((w.load??3800)/3800,0,1.35);
    const yawRate=p.yawRate??0,heading=p.yaw??0;
    const vx=(p.vx??p.speed*sin(heading))+(w.z-(p.z??0))*yawRate;
    const vz=(p.vz??p.speed*cos(heading))-(w.x-(p.x??0))*yawRate;
    const rolling=sqrt(vx*vx+vz*vz),spin=.367*abs(w.omega??0);
    const speed=max(rolling,spin*skid);
    const gx=w.dx??0,gz=w.dz??0,x=w.x,z=w.z,y=w.height+.018+.008*(w.roughness??0);
    const ux=x-h.x,uz=z-h.z;
    if(!h.touch||ux*ux+uz*uz>49||abs(y-h.y)>2.8){
      h.touch=true;h.x=x;h.y=y;h.z=z;h.carry=0;h.printing=false
    }
    if(speed<.16||load<.01){
      h.printing=false;h.carry=0;h.x=x;h.y=y;h.z=z;return
    }

    const yaw=heading+(w.steer??0),fx=sin(yaw),fz=cos(yaw);
    const rev=(vx*fx+vz*fz<-.1||rolling<.1&&w.omega<0)?-1:1;
    const lateral=(i&1)?-1:1;
    const damp=clamp(wet*.59+film*.77);
    const impression=clamp(.24*loose+.15*soft+.13*damp+.54*skid);
    if(impression>.018){
      // Store a connected pair of sloped half-axles at each stamp. On a
      // sideways skid, project enough width across the actual slide.
      const k=rolling>.4?skid*.73:0;
      const rx=lerp(fz,rev*vz/max(.4,rolling),k),rz=lerp(-fx,-rev*vx/max(.4,rolling),k);
      const width=(.097+.019*load+.024*skid)/max(.4,sqrt(rx*rx+rz*rz));
      const a=rx*width,c=rz*width,b=gx*a+gz*c;
      const dx=x-h.ax,dy=y-h.ay,dz=z-h.az;
      const distance2=dx*dx+dy*dy+dz*dz;
      if(!h.printing||distance2>(this.lean?.34:.17)){
        if(h.printing&&distance2<49){
          const opacity=impression*min(1.13,.37+.54*load);
          this.pool.segment(h.ax,h.ay,h.az,x,y,z,h.rx,h.ry,h.rz,a,b,c,
            this.clock.value,opacity,2+2*skid,h.phase);
          h.phase=(h.phase+7*sqrt(distance2))%1
        }
        h.printing=true;h.ax=x;h.ay=y;h.az=z;h.rx=a;h.ry=b;h.rz=c
      }
    }else h.printing=false;

    // A continuous emission budget belongs to each wheel. A wheel over a
    // puddle need not match its dry, unloaded or airborne neighbour.
    const dust=(1-wet)*(1-wet)*clamp(1.1*loose+.17*soft+.67*skid);
    const spray=clamp(wet*wet*.75+film*.96)*smooth(1,8,speed);
    const activity=clamp(dust+spray)*smooth(.75,6,speed)*min(1.22,.33+.69*load);
    const rate=(this.lean?.53:1)*(i<2?.83:1)*activity*min(134,11+3.46*speed+32*skid+39*film);
    const credit=h.carry+rate*dt,n=Math.floor(credit);
    h.carry=credit-n;
    if(n>0){
      const rnd=this.seed,water=spray/(dust+spray);
      const energy=min(1.28,.14+.036*speed+.21*skid),t=this.clock.value;
      const smoke=loose<.08,grass=w.material==='grass';
      const spread=clamp(.24+.039*speed+.17*skid,.32,1);
      const wind=.34+.22*sin(time*.8+w.z*.047);
      for(let j=0;j<n;j++){
        const age=(n-1-j+h.carry)/rate,f=clamp(1-age/dt);
        const spatter=rnd()<water,chip=!spatter&&!smoke&&rnd()<.29;
        const drop=spatter&&rnd()<.69;
        const off=(rnd()-.5)*.24,behind=rev*(.06+rnd()*.14);
        const sx=fz*off-fx*behind,sz=-fx*off-fz*behind;
        const px=lerp(h.x,x,f)+sx,pz=lerp(h.z,z,f)+sz,py=lerp(h.y,y,f)+.027+gx*sx+gz*sz;
        const forward=rev*energy*(.35+rnd()*(chip?5.4:drop?4.7:1.55));
        const side=energy*(lateral*(.33+rnd()*(spatter?4.3:2.1))+skid*1.6*(rnd()-.5));
        const drift=chip||drop?.17:.11;
        const dx=vx*drift+side*fz-forward*fx+wind,dz=vz*drift-side*fx-forward*fz;
        const rise=.25+energy*(.29+rnd()*(drop?3.7:chip?3.3:1.58));
        const dy=rise+gx*dx+gz*dz;
        if(drop){
          this.pool.quad(px,py,pz,t-age,dx,dy,dz,.37+.33*rnd(),
            .72,.86,1,.43+.38*rnd(),DROP,.009+.019*rnd(),.48,.018)
        }else if(spatter){
          this.pool.quad(px,py,pz,t-age,dx,dy,dz,.53+.44*rnd(),
            .53,.63,.71,.13+.14*rnd(),MIST,(.41+.42*rnd())*spread,1.42,0)
        }else if(chip){
          this.pool.quad(px,py,pz,t-age,dx,dy,dz,.47+.26*rnd(),
            .12,.088,.053,.91,GRIT,.018+.035*rnd(),.27,.005)
        }else{
          const shade=.71+.56*rnd();
          const red=smoke?.44:grass?.22:.37,green=smoke?.45:grass?.19:.246,blue=smoke?.46:grass?.081:.145;
          this.pool.quad(px,py,pz,t-age,dx,dy,dz,1.02+.64*rnd(),
            red*shade,green*shade,blue*shade,.16+.15*rnd(),DUST,(.44+.69*rnd())*spread,1.55,0)
        }
      }
    }
    h.x=x;h.y=y;h.z=z
  }

  update(pose,dt,time){
    if(this.disposed)return;
    const elapsed=Number.isFinite(dt)?max(0,dt):0;
    this.clock.value+=elapsed;
    if(this.mesh.visible&&this.clock.value>=this.pool.until)this.pool.clear();
    this.contacts=0;
    if(elapsed>0&&elapsed<=.3&&pose?.wheels){
      for(let i=0;i<4;i++)this._wheel(pose,pose.wheels[i],i,elapsed,time??this.clock.value)
    }else if(elapsed>.3||!pose?.wheels){
      for(const h of this.history)h.touch=false
    }
    this.pool.flush(this.clock.value)
  }

  hit(hit){
    if(this.disposed||!hit)return false;
    const {x,y,z,nx,nz,broken}=hit;
    const force=clamp(hit.severity??hit.speed/16);
    if(!(force>.015)||!Number.isFinite(x+y+z+nx+nz))return false;
    const count=Math.ceil((7+force*39)*(this.lean?.58:1)),rnd=this.seed;
    const t=this.clock.value;
    for(let i=0;i<count;i++){
      const tangent=(rnd()-.5)*(.9+2.6*force);
      const px=x+nz*tangent*.12,pz=z-nx*tangent*.12,py=y+(rnd()-.5)*.23;
      const spark=i%3===0||(i%3===1&&!broken),dust=!spark&&i%5===2;
      const speed=(.45+.84*force)*(spark?7.2:dust?1.77:4.7);
      const outward=-(.13+rnd())*speed;
      const side=tangent*speed;
      const vx=nx*outward+nz*side,vz=nz*outward-nx*side,vy=(rnd()-.18)*speed;
      if(spark){
        this.pool.quad(px,py,pz,t,vx,vy,vz,.15+.36*rnd(),
          4.65,.76+.85*rnd(),.066,.98,SPARK,.014+.021*rnd(),.65,.027)
      }else if(dust){
        this.pool.quad(px,py,pz,t,vx,vy,vz,.61+.43*rnd(),
          .34,.29,.26,.23,DUST,.55+.47*rnd(),1.79,0)
      }else{
        const glass=rnd()<.31;
        this.pool.quad(px,py,pz,t,vx,vy,vz,.51+.57*rnd(),
          glass?.55:.25,glass?.68:.069,glass?.74:.028,glass?.63:.94,
          SHARD,.022+rnd()*(.034+.061*force),.42,0)
      }
    }
    this.hits++;this.pool.flush(t);return true
  }

  report(){
    const {emitted,capacity,bytes,uploadBytes,lastUploadBytes,data:d,count:n,stride}=this.pool;
    const report={active:0,tracks:0,dust:0,mist:0,drops:0,grit:0,sparks:0,shards:0,
      contacts:this.contacts,hits:this.hits,emitted,capacity,bytes,uploadBytes,lastUploadBytes,
      draws:0,triangles:0,lean:this.lean};
    if(this.disposed||!this.mesh.visible)return report;
    const t=this.clock.value;
    for(let j=0;j<stride*n;j+=stride){
      if(t>=d[j+3]+d[j+7])continue;
      if(d[j+11]<0)report.tracks++;else report[kinds[d[j+12]]]++;
      report.active++
    }
    report.draws=1;report.triangles=n*2;
    return report
  }

  dispose(){
    if(this.disposed)return;
    this.disposed=true;
    this.pool.dispose();this.mesh=this.ground=null
  }
}
