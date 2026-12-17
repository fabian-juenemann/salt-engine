// Wheel coordinates have unit radius. +X faces out, zero azimuth is up.
// One mesh is instanced four times, scaling only the barrel for rear width.
import {DynamicDrawUsage,InstancedMesh,Object3D,Vector3} from 'three';
import {WheelLinks} from '../engine/vehicle-rig.js';
export {linkMatrix as connect} from '../engine/vehicle-rig.js';
import {Shell,finish,STENCIL,SATIN,tau} from './formula-car-shape.js';
import {word,crest} from './formula-car-type.js';

const band=(x,r,t)=>[x,r*Math.cos(t),r*Math.sin(t)];
const sides=[1,-1,1,-1],half=.428;
function annulus(b,m,x,r,w,n=48){
  b.lathe(m,[0,0,0],0,[[x,r],[x,r+w]],n)
}
function slick(b,p,l){
  // The straight middle of the outside flank carries four raised markings.
  b.lathe(p.rubber,[0,0,0],0,[
    [.345,.626,.76],[.392,.681,.83],[.422,.73,.96],[half,.766,1],[half,.887,1],
    [.42,.925,.99],[.399,.964,.99],[.363,.986,.94],[.306,.997,1],
    [.16,1,.97],[-.16,1,1],[-.306,.997,.96],[-.363,.986,1],[-.401,.959,.96],
    [-.422,.912,.95],[-half,.843,.9],[-.424,.726,.82],[-.383,.646,.69]
  ],56);
  annulus(b,p.dark,.422,.724,.006,56);
  annulus(b,p.edge,.4285,.878,.014,56);
  annulus(b,p.black,.4289,.758,.008,56);
  const chalk=finish(l.ink,STENCIL),signal=finish(l.accent,STENCIL);
  const brand=(at,len,offset=.786,height=.078)=>(u,v)=>band(.43,offset+v*height,at+(.5-u)*len);
  word(b,chalk,'CORSA',brand(.07,.717),1.46,.17,2.32,2);
  word(b,chalk,'SLICK',brand(Math.PI,.627,.794,.063),1.31,.1);
  for(const a of [-1.52,1.54]){
    crest(b,signal,brand(a,.224));
    b.grid(chalk,9,1,(u,v)=>band(.43,.817+.016*v,a+.154+u*.425))
  }
  // One mould parting line, with no grooves on the dry compound.
  b.lathe(finish(0x302e31,SATIN),[0,0,0],0,[[.088,1.001],[.095,1.001]],56)
}

function forged(b,p){
  b.lathe(p.dark,[0,0,0],0,[[-.39,.665],[-.398,.609],[-.343,.576],[.303,.576],[.346,.615]],40);
  b.lathe(p.rim,[0,0,0],0,[[.301,.581],[.373,.589],[.402,.62],[.395,.664],[.368,.681]],48);
  annulus(b,p.nickel,.404,.623,.014);
  annulus(b,p.seal,.399,.642,.012);
  // A forked spoke has a wider, dark return and a machined front edge.
  for(let i=0;i<10;i++){
    const a=i*tau/10;
    for(const sign of [-1,1]){
      const root=band(.363,.16,a+.055*sign),tip=band(.353,.598,a-.061+.157*sign);
      const slot=(p,t)=>[p[0],p[1]-Math.sin(a)*t,p[2]+Math.cos(a)*t];
      const A=slot(root,-.034),B=slot(root,.034),C=slot(tip,.023),D=slot(tip,-.023);
      const E=[.265,A[1],A[2]],F=[.268,B[1],B[2]],G=[.277,C[1],C[2]],H=[.277,D[1],D[2]];
      b.panel(p.rim,A,B,C,D);b.panel(p.dark,A,D,H,E);
      b.panel(p.rim,B,F,G,C);b.panel(p.dark,E,H,G,F)
    }
  }
  b.lathe(p.rim,[0,0,0],0,[[.122,.194],[.327,.216],[.368,.195],[.383,.123]],24);
  b.lathe(p.coal,[0,0,0],0,[[.374,.151],[.389,.14],[.389,.084]],22);
  b.lathe(p.nickel,[0,0,0],0,[[.387,.103],[.445,.1],[.454,.08],[.454,.055]],12);
  b.lathe(p.seal,[0,0,0],0,[[.455,.058],[.384,.053],[.383,0]],12);
  for(let i=0;i<10;i++){
    const t=i*tau/10;
    b.rod(p.black,band(.374,.161,t),band(.389,.161,t),.017,.017,5,true)
  }
  // Brake bell and swept cooling slots. The caliper is on the other batch.
  b.lathe(p.rotor,[0,0,0],0,[[.044,.194],[.044,.495],[.141,.495],[.141,.193]],36);
  annulus(b,p.dark,.142,.209,.103,32);
  for(let i=0;i<22;i++){
    const t=tau*i/22;
    b.panel(p.seal,band(.146,.331,t),band(.146,.331,t+.051),band(.146,.474,t+.134),band(.146,.474,t+.11))
  }
}

function brake(b,p){
  b.lathe(p.dark,[0,0,0],0,[[-.548,.118],[-.498,.231],[-.384,.338],[-.224,.387],[.036,.397]],18);
  b.grid(p.edge,12,4,(u,v,i,j)=>{
    const x=[-.06,.161,.218,.221,.168][j],r=[.546,.548,.515,.341,.315][j];
    return band(x,r,-1.57+(u-.5)*.995)
  });
  for(const a of [-1.77,-1.37])
    b.rod(p.bright,band(.219,.431,a),band(.241,.431,a),.043,.044,6,true);
  // Carbon brake duct on the inboard face. Backing plates follow steering.
  b.loft(p.coal,[[-.18,-.432,.036,.08,.114],[.232,-.462,.022,.121,.189],[.54,-.517,.041,.092,.147]],9,1);
  b.box(p.vent,[-.514,.039,.546],[.145,.214,.013]);
  b.rod(p.rib,[-.516,.289,0],[-.514,-.244,0],.066,.054,8,true)
}
function wishbone(b,p){
  b.lathe(p.rib,[0,0,0],1,[[0,.96],[.078,.94],[.895,.75],[1,.93]],7);
  for(const y of [.054,.889])b.lathe(p.nickel,[0,0,0],1,[[y,1.04],[y+.034,1.04]],7)
}
function part(parent,p,l,make,name,count){
  const b=new Shell();make(b,p,l);
  const m=new InstancedMesh(b.build(name),parent.material,count);
  m.name=name;m.frustumCulled=false;
  m.instanceMatrix.setUsage(DynamicDrawUsage);
  parent.root.add(m);return m
}

// Mounts on the tub are in design coordinates. The final three values
// describe vertical and fore/aft offsets at the upright and rod thickness.
// Steering moves the outboard ends. Wheel spin never drags the wishbones.
const front=[
  [.113,.284,2.117,-.101,.027,.014],[.131,.321,1.399,-.101,-.016,.014],
  [.106,.433,2.073,.099,.022,.015],[.124,.514,1.462,.099,-.016,.016],
  [.115,.371,2.196,.012,.102,.009],[.117,.532,1.665,-.082,.031,.011]
];
const rear=[
  [.087,.236,-1.815,-.097,-.022,.015],[.157,.214,-1.262,-.097,.021,.015],
  [.104,.407,-1.823,.088,-.028,.018],[.131,.471,-1.217,.088,.035,.017],
  [.115,.292,-1.939,-.023,-.082,.011],[.118,.488,-1.442,-.087,.028,.012],
  [.139,.353,-1.565,.002,0,.026]
];

export class RunningGear extends WheelLinks{
  constructor(car,p,config){
    const {wheelbase,track,radius,cg,front:balance,livery}=config;
    const tyres=part(car,p,livery,(b,paint,l)=>{slick(b,paint,l);forged(b,paint)},'Forged rims and slicks',4);
    const brakes=part(car,p,livery,brake,'Uprights and brake ducts',4);
    const rods=part(car,p,livery,wishbone,'Wishbones and steering links',2*(front.length+rear.length));
    const sx=track/1.65,sz=wheelbase/3.4,dz=(.46-balance)*wheelbase;
    const wheels=sides.map((s,i)=>{
      const pivot=new Object3D();
      pivot.name=['FL','FR','RL','RR'][i];car.root.add(pivot);
      const width=i<2?radius:radius*1.234;
      const anchors=(i<2?front:rear).map(([x,y,z,up,fwd,r])=>({
        a:new Vector3(x*s*sx,y-cg,z*sz+dz),
        b:new Vector3(-s*width*.51,up*radius/.355,fwd*radius/.355),r
      }));
      return {
        pivot,anchors,scale:new Vector3(s*width,radius,s*radius),
        origin:new Vector3(s*.5*track,radius-cg,((i<2?1:0)-balance)*wheelbase)
      }
    });
    super({tyres,brakes,rods,wheels,radius})
  }
}
