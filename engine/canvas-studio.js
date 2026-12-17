import {BackSide,DoubleSide} from 'three';
import {CanvasRenderer} from './fallback.js';
import {clamp} from './math.js';

// A compressed shoulder keeps the sheen from washing out coloured metals.
function roll(x){return x*(1+.12*x)/(1+.96*x)}

// Smooth a one-pixel turn in a high-contrast edge. Nearly straight edges
// and low-contrast surface detail stay untouched. Input and output never
// alias, so a dirty rectangle cannot feed smoothing back into the next frame.
function smoothEdges(src,out,rgba,w,h,left,top,right,bottom){
  const pitch=w*4,mask=0x00ff00ff;
  for(let y=top;y<bottom;y++){
    let i=y*w+left;
    const end=y*w+right;
    if(!y||y===h-1){out.set(src.subarray(i,end),i);continue}
    if(!left){out[i]=src[i];i++}
    const stop=right===w?end-1:end;
    for(;i<stop;i++){
      const a=src[i],k=i*4+1,g=rgba[k];
      const l=rgba[k-4]-g,r=rgba[k+4]-g,u=rgba[k-pitch]-g,d=rgba[k+pitch]-g;
      // Fast reject for flat runs. A negative signed delta after bias
      // always fails the unsigned comparison.
      if((((l+24)|(r+24)|(u+24)|(d+24))>>>0)<48){out[i]=a;continue}
      const dx=Math.abs(l)>Math.abs(r)?-1:1,dy=Math.abs(u)>Math.abs(d)?-w:w;
      const x=dx===1?r:l,v=dy===w?d:u;
      const contrast=Math.max(Math.abs(x),Math.abs(v));
      if(contrast<24){out[i]=a;continue}
      let b,c;
      if(x*v>0&&Math.min(Math.abs(x),Math.abs(v))>contrast*.52){
        b=src[i+dx];c=src[i+dy]
      }else{
        const along=Math.abs(x)>Math.abs(v),offset=along?dx:dy,side=along?pitch:4;
        const j=k+offset*4;
        if(Math.min(Math.abs(rgba[j-side]-g),Math.abs(rgba[j+side]-g))>contrast*.37){
          out[i]=a;continue
        }
        b=src[i+offset];c=a
      }
      // Two channel pairs in parallel. The 10:3:3 weights sum to 16.
      const low=((a&mask)*10+(b&mask)*3+(c&mask)*3)>>>4;
      const high=(((a>>>8)&mask)*10+((b>>>8)&mask)*3+((c>>>8)&mask)*3)>>>4;
      out[i]=(low&mask)|((high&mask)<<8)
    }
    if(i<end)out[i]=src[i]
  }
}

// An optional studio for isolated objects. Work scales with transformed
// vertices. The depth test, clipper and texture sampler stay in CanvasRenderer.
export class StudioCanvasRenderer extends CanvasRenderer{
  constructor({backdrop=null,floor=null,smoothEdges=false,...options}={}){
    super(options);
    if(floor!==null&&!floor?.isMesh)throw TypeError('Expected a floor mesh or null');
    this.smoothEdges=!!smoothEdges;this.output=this.resolved=null;
    this.floor=floor;this.card=null;this.setBackdrop(backdrop)
  }
  // A single transparent ground decal may enter the opaque cache only when
  // the caller knows all moving objects remain in front of this plane.
  submit(mesh,camera,fixed){
    const start=this.queue.length;
    super.submit(mesh,camera,fixed);
    if(!fixed||mesh!==this.floor)return;
    for(let i=start;i<this.queue.length;i++){
      const item=this.queue[i];
      if(item.blend&&item.mat.depthTest){item.fixed=true;this.fixedCalls++}
    }
  }
  setBackdrop(paint){
    if(this.disposed)throw Error('Canvas renderer disposed');
    if(paint!==null&&typeof paint!=='function')throw TypeError('Expected a backdrop painter or null');
    this.paint=paint;this.card=null;this.invalidate();return this
  }
  setSize(width,height,updateStyle=true){
    const w=this.width,h=this.height;
    super.setSize(width,height,updateStyle);
    if(w!==this.width||h!==this.height)this.output=this.resolved=this.card=null
  }
  beginFrame(hex){
    super.beginFrame(hex);
    if(!this.paint||this.info.render.cache==='hit')return;
    if(!this.card){
      const data=new Uint8ClampedArray(this.packed.byteLength);
      this.paint(data,this.width,this.height);
      this.card=new Uint32Array(data.buffer)
    }
    const card=this.card,w=this.width;
    if(this.full)this.packed.set(card);
    else if(this.prevRight>this.prevLeft){
      for(let y=this.prevTop;y<this.prevBottom;y++){
        const start=y*w+this.prevLeft;
        this.packed.set(card.subarray(start,y*w+this.prevRight),start)
      }
    }
  }
  prepare(item){
    if(!super.prepare(item))return false;
    const m=this.material,mat=item.mat;
    m.studio=!!(m.lit&&mat.isMeshStandardMaterial);
    if(m.studio){
      const rough=clamp(mat.roughness,.04,1);
      m.blur=rough*rough;
      m.coat=clamp(mat.clearcoat||0);
      m.diffuse=1-.86*m.metal;
      m.gloss=(1-.84*m.blur)*(1+.65*m.coat);
      // The short and long axes of a reflected luminous panel.
      m.short=1/(.024+.32*m.blur);m.long=1/(.26+.26*m.blur)
    }
    return true
  }
  shade(i,id,n){
    const m=this.material;
    if(!m.studio)return super.shade(i,id,n);
    const v=this.vertices,x=v[i+9],y=v[i+10],z=v[i+11];
    let vx=this.eye.x-x,vy=this.eye.y-y,vz=this.eye.z-z;
    const len=1/Math.sqrt(vx*vx+vy*vy+vz*vz+1e-12);
    vx*=len;vy*=len;vz*=len;
    let nx=n.x,ny=n.y,nz=n.z,d=nx*vx+ny*vy+nz*vz;
    if(m.side===BackSide||m.side===DoubleSide&&d<0){nx=-nx;ny=-ny;nz=-nz;d=-d}
    const rx=2*d*nx-vx,ry=2*d*ny-vy,rz=2*d*nz-vz;
    const a=this.ambient;
    let dr=a.r,dg=a.g,db=a.b,sr=a.r,sg=a.g,sb=a.b;
    for(let j=0;j<this.lightCount;j++){
      const l=this.lights[j],c=l.color;
      let lx=l.dir.x,ly=l.dir.y,lz=l.dir.z,power=1;
      if(l.kind==='sky'){
        const t=(nx*lx+ny*ly+nz*lz+1)*.5,g=l.ground;
        dr+=t*c.r+(1-t)*g.r;dg+=t*c.g+(1-t)*g.g;db+=t*c.b+(1-t)*g.b;
        // A broad ceiling above a dark equator and a smaller floor bounce.
        const h=rx*lx+ry*ly+rz*lz,p=.055+(h>0?h*h*2.6:0),q=h<0?.85*h*h:0;
        sr+=p*c.r+q*g.r;sg+=p*c.g+q*g.g;sb+=p*c.b+q*g.b;
        continue
      }
      if(l.kind==='point'){
        lx-=x;ly-=y;lz-=z;
        const distance=Math.sqrt(lx*lx+ly*ly+lz*lz+1e-12);
        if(l.distance>0&&distance>=l.distance)continue;
        lx/=distance;ly/=distance;lz/=distance;
        power=1/Math.max(.01,distance**l.decay);
        if(l.distance>0)power*=(1-(distance/l.distance)**4)**2
      }
      const nl=nx*lx+ny*ly+nz*lz;
      if(nl<=0)continue;
      const diffuse=nl*power;
      dr+=diffuse*c.r;dg+=diffuse*c.g;db+=diffuse*c.b;
      const facing=rx*lx+ry*ly+rz*lz;
      if(facing<=0)continue;
      const dx=rx*lz-rz*lx,dy=ry-ly;
      const dist=(ly>.65?dx*dx*m.long+dy*dy*m.short:dx*dx*m.short+dy*dy*m.long);
      const panel=power*facing*facing*(.16+4.4/(1+dist*dist));
      sr+=panel*c.r;sg+=panel*c.g;sb+=panel*c.b
    }
    const b=m.base,e=m.emit,c=m.colors;
    const u=1-clamp(d),f=u*u*u*u*u,metal=m.metal,base=(.042+.025*m.coat)*(1-metal);
    const glint=m.gloss*(f+(1-f)*base),tint=m.gloss*(1-f)*metal,k=m.diffuse;
    v[i+4]=roll((k*dr*b.r+sr*(glint+tint*b.r))*(c?c.getX(id):1)+e.r);
    v[i+5]=roll((k*dg*b.g+sg*(glint+tint*b.g))*(c?c.getY(id):1)+e.g);
    v[i+6]=roll((k*db*b.b+sb*(glint+tint*b.b))*(c?c.getZ(id):1)+e.b)
  }
  present(){
    if(!this.smoothEdges)return super.present();
    const w=this.width,h=this.height;
    if(!this.resolved){
      this.resolved=this.ctx.createImageData(w,h);
      this.output=new Uint32Array(this.resolved.data.buffer,this.resolved.data.byteOffset,w*h)
    }
    if(!this.full){
      this.prevLeft=Math.max(0,Math.min(this.left,this.prevLeft)-1);
      this.prevTop=Math.max(0,Math.min(this.top,this.prevTop)-1);
      this.prevRight=Math.min(w,Math.max(this.right,this.prevRight)+1);
      this.prevBottom=Math.min(h,Math.max(this.bottom,this.prevBottom)+1)
    }
    const raw=this.image;
    smoothEdges(this.packed,this.output,raw.data,w,h,
      this.full?0:this.prevLeft,this.full?0:this.prevTop,this.full?w:this.prevRight,this.full?h:this.prevBottom);
    this.image=this.resolved;
    try{super.present()}finally{this.image=raw}
  }
  report(){
    const report=super.report();
    report.backdropBytes=this.card?.byteLength||0;report.edgeBytes=this.output?.byteLength||0;
    report.bytes+=report.backdropBytes+report.edgeBytes;
    return report
  }
  dispose(){
    this.output=this.resolved=this.card=this.paint=this.floor=null;super.dispose()
  }
}
