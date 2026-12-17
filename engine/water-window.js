// Horizontal mirrors retain the screen Y coordinate. The centre horizon
// shifts with pitch. Camera roll raises one outside edge above that centre.
function offAxis(camera,m,p){
  return !camera.isPerspectiveCamera||m[5]<=.0001||p[8]||p[9]||!(p[0]>0&&p[5]>0)
}
export function waterRows(camera,rows,padY=0,border=2,overscan=1){
  if(!Number.isSafeInteger(rows)||rows<0||!Number.isFinite(padY)||padY<0||
     !Number.isSafeInteger(border)||border<0)throw RangeError('Bad water window size or padding');
  const m=camera.matrixWorld.elements,p=camera.projectionMatrix.elements;
  if(offAxis(camera,m,p))return rows;
  const up=(m[9]+Math.abs(m[1])/p[0])*p[5]/m[5]*overscan;
  return Math.max(0,Math.min(rows,Math.ceil(rows*(.5+padY+up*.5))+border))
}

export class WaterWindow{
  constructor(mirror,{front=Infinity,maxRoughness=.68,margin=.002}={}){
    if(!mirror?.plane||!mirror.target?.scissor||!mirror.uniforms?.planarFlags)
      throw TypeError('Expected a planar reflection');
    if(!(Number.isFinite(front)||front===Infinity)||!Number.isFinite(maxRoughness)||
      maxRoughness<0||maxRoughness>1||!Number.isFinite(margin)||margin<0)
      throw RangeError('Bad water extent, roughness or margin');
    this.mirror=mirror;this.front=front;this.maxRoughness=maxRoughness;
    this.margin=margin;this.coverage=1;this._enabled=true
  }
  get enabled(){return this._enabled}
  set enabled(v){
    this._enabled=!!v;
    if(!this._enabled)this._full();
    this.mirror.invalidate()
  }
  _full(){
    const t=this.mirror.target;
    if(t.scissorTest)this.mirror.invalidate();
    t.scissorTest=false;this.coverage=1;return true
  }
  fit(camera,slope=0,uvPad=0){
    if(!Number.isFinite(slope)||slope<0)throw RangeError('Expected a nonnegative water slope');
    const mirror=this.mirror,n=mirror.plane.normal,t=mirror.target;
    const os=mirror.overscan??1;
    const W=t.width,H=t.height,p=camera.projectionMatrix.elements,m=camera.matrixWorld.elements;
    const height=m[13]+mirror.plane.constant;
    if(!this._enabled||offAxis(camera,m,p)||m[5]<.01||n.x||n.z||n.y<=0||height<=0)return this._full();
    const reach=2*Math.abs(mirror.uniforms.planarFlags.value.z)*slope/Math.hypot(1,slope)+this.margin;
    const zSpeed=Math.abs(m[10])+Math.abs(m[2]/p[0])+Math.abs(m[6]/p[5]);
    const depth=Math.max(.001,(m[14]-this.front-reach)/Math.max(.001,zSpeed));
    const lower=((-height-reach)/depth+m[9]-Math.abs(m[1]/p[0]))*p[5]/m[5]*os;
    const footprint=mirror.mips?this.maxRoughness**2*Math.min(W,H)*mirror.blur:1;
    const pad=2+2**Math.ceil(Math.log2(Math.max(1,footprint)))+Math.ceil(Math.abs(uvPad)*H);
    const from=Math.max(0,Math.floor((lower*.5+.5)*H)-pad);
    const to=height>reach?waterRows(camera,H,0,pad,os):H;
    this.coverage=Math.max(0,to-from)/H;
    if(to<=from)return false;
    const r=t.scissor;
    if(t.scissorTest&&(from<r.y||to>r.y+r.w))mirror.invalidate();
    r.set(0,from,W,to-from);t.scissorTest=this.coverage<1;
    return true
  }
}
