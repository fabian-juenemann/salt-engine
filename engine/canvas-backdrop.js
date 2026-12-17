// Optional CPU rasterizer. Reuse the same 3D meshes, lights and raycasts.
import {Vector3} from 'three';
import {CanvasRenderer} from './fallback.js';
import {backdropRandom} from './scene-backdrop.js';

function halo(ctx,x,y,r,tint){
  const light=ctx.createRadialGradient(x,y,0,x,y,r);
  light.addColorStop(0,tint+'c0');light.addColorStop(.31,tint+'48');light.addColorStop(1,tint+'00');
  ctx.fillStyle=light;ctx.fillRect(x-r,y-r,2*r,2*r)
}
function landscape(renderer,e){
  const ctx=renderer.getContext(),v=new Vector3(),p=new Vector3(),bursts=[];
  const canvas=typeof OffscreenCanvas==='function'?new OffscreenCanvas(1,1):globalThis.document?.createElement('canvas');
  const sky=canvas?.getContext('2d',{willReadFrequently:true});
  if(!sky)throw Error('Expected a 2D canvas for the background');
  const moon=new Vector3(...(e.moon?.at??[14,6,-70]));
  const radius=(e.moon?.radius??4)/Math.max(1,moon.length());
  let background,mx,my,mr;
  function paint(w,h){
    const rand=backdropRandom(e.seed??33);
    canvas.width=w;canvas.height=h;
    const gradient=sky.createLinearGradient(0,0,0,h*.64);
    gradient.addColorStop(0,e.sky??'#101a33');gradient.addColorStop(.55,'#1c4865');
    gradient.addColorStop(1,e.horizon??'#4d84af');sky.fillStyle=gradient;sky.fillRect(0,0,w,h);
    for(let i=0;i<Math.min(e.stars??0,2000);i++){
      sky.globalAlpha=rand();sky.fillStyle='#ffefdd';sky.fillRect(rand()*w,rand()*h*.57,1,1)
    }
    sky.globalAlpha=1;
    if(mr>0){
      const tint=e.moon.color??'#ffeecf';
      halo(sky,mx,my,mr*3.1,tint);sky.fillStyle=tint;sky.beginPath();sky.arc(mx,my,mr,0,7);sky.fill()
    }
    if(e.islands){
      sky.fillStyle=e.islands.color??'#21324e';sky.beginPath();sky.moveTo(0,h);
      for(let x=0;x<=w+7;x+=7)sky.lineTo(x,h*(.58+.04*Math.sin(x*.025)+rand()*.07));
      sky.lineTo(w,h);sky.fill()
    }
    background=sky.getImageData(0,0,w,h).data
  }
  return {reset(){bursts.length=0},dispose(){bursts.length=0;background=null;canvas.width=canvas.height=0},
    get bytes(){return background?.byteLength??0},
    burst(at,tint,t=renderer.time){
      if(!at?.isVector3||!Number.isFinite(t))throw TypeError('Expected Vector3 and finite burst time');
      const slot=bursts.length>=8?bursts.shift():{at:new Vector3()};
      slot.at.copy(at);slot.tint=tint;slot.t=t;bursts.push(slot)
    },
    paint(camera,t,base){
      const w=renderer.width,h=renderer.height;
      if(e.moon){
        v.copy(moon).transformDirection(camera.matrixWorldInverse);
        const zoom=v.z<-.01?-h*.5*camera.projectionMatrix.elements[5]/v.z:0;
        const x=Math.round(w*.5+v.x*zoom),y=Math.round(h*.5-v.y*zoom),r=Math.min(w+h,Math.round(radius*zoom));
        if(x!==mx||y!==my||r!==mr){mx=x;my=y;mr=r;background=null}
      }
      if(w!==canvas.width||h!==canvas.height||!background)paint(w,h);
      const a=renderer.image.data;
      p.set(0,e.water?.level??0,0).project(camera);
      const line=e.water?Math.min(h,Math.max(1,Math.floor(h*(1-p.y)*.5))):h;
      const horizon=e.water?Math.min(line,h*.515):h;
      const red=base>>16,g=base>>8&255,b=base&255;
      for(let y=0;y<h;y++){
        const mirror=y>=line?Math.max(0,Math.min(line-1,2*line-y+Math.round(Math.sin(y*12+t)*3))):-1;
        const shift=Math.round(Math.sin(y*7+t*2)*4);
        const depth=y>=horizon&&mirror<0?1-(y-horizon)/(line-horizon):0;
        const shine=depth*depth*(1+.1*Math.sin(y*4+t));
        for(let x=0,i=y*w*4;x<w;x++,i+=4){
          if(renderer.depth[i>>2]!==Infinity||a[i]!==red||a[i+1]!==g||a[i+2]!==b)continue;
          if(y>=horizon&&mirror<0){
            a[i]=12+92*shine;a[i+1]=23+54*shine;a[i+2]=42+63*shine
          }else if(mirror<0){a[i]=background[i];a[i+1]=background[i+1];a[i+2]=background[i+2]}
          else{
            const j=(mirror*w+Math.min(w-1,Math.max(0,x+shift)))*4;
            a[i]=a[j]*.55;a[i+1]=a[j+1]*.6+10;a[i+2]=a[j+2]*.74+18
          }
        }
      }
    },
    finish(camera,t){
      const w=renderer.width,h=renderer.height;
      ctx.save();ctx.globalCompositeOperation='lighter';
      for(const glow of renderer.glows)if(glow.visible&&glow.material?.visible){
        glow.getWorldPosition(v);
        const size=glow.scale.x*h/(Math.max(.5,v.distanceTo(camera.position))*2.2);
        v.project(camera);if(v.z<1&&Number.isFinite(v.x+v.y))halo(ctx,w*(v.x+1)*.5,h*(1-v.y)*.5,size,'#'+glow.material.color.getHexString())
      }
      for(const q of bursts){
        const age=t-q.t;if(age>1.5||age<=0)continue;
        v.copy(q.at).project(camera);if(v.z>=1||!Number.isFinite(v.x+v.y))continue;ctx.globalAlpha=1-age/1.5;
        halo(ctx,w*(v.x+1)*.5,h*(1-v.y)*.5,age*h*.38,q.tint??'#ffe495')
      }
      ctx.restore()
    }}
}

// Compose directly in the rasterizer's current colour buffer. A full update
// avoids trails and makes a readback from the visible canvas unnecessary.
export class BackdropCanvasRenderer extends CanvasRenderer{
  constructor({environment={},...options}={}){
    super({...options,partial:false});
    this.time=0;this.glows=new Set();this.effects=landscape(this,environment)
  }
  render(scene,camera){
    this._eye=camera;
    this._sky=(scene.background?.isColor?scene.background:this.clearColor).getHex();
    try{super.render(scene,camera)}finally{this._eye=null}
  }
  present(){
    this.effects.paint(this._eye,this.time,this._sky);
    super.present();this.effects.finish(this._eye,this.time)
  }
  report(){
    const report=super.report();report.backdropBytes=this.effects.bytes;report.bytes+=report.backdropBytes;
    return report
  }
  dispose(){if(this.disposed)return;this.glows.clear();this.effects.dispose();super.dispose()}
}
