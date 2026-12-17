import {Matrix4} from 'three';

// Scissor a full-resolution secondary projection. Keep the original camera
// and UV mapping, since a cropped lens would move every reflected sample.
export class ApertureWindow{
  #clip=new Matrix4();#x;#y;#dx;#dy;#border;#flip;
  constructor({size,matrix=new Matrix4(),flipX=false,pad=[0,0],border=2}){
    if(!(size?.length===2&&size.every(v=>Number.isFinite(v)&&v>0))||
       !(pad?.length===2&&pad.every(v=>Number.isFinite(v)&&v>=0))||
       !Number.isSafeInteger(border)||border<0||!matrix?.isMatrix4)
      throw RangeError('Expected positive aperture size, a world matrix and nonnegative margins.');
    this.matrix=matrix;
    this.#x=size[0]*.5;this.#y=size[1]*.5;this.#flip=flipX;
    this.#dx=pad[0];this.#dy=pad[1];this.#border=border
  }
  fit(out,camera,width,height,rows=height){
    if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||
      !Number.isSafeInteger(rows)||rows<0||rows>height)throw RangeError('Invalid target dimensions or row limit.');
    out.set(0,0,width,rows);
    if(!rows)return false;
    const p=camera.projectionMatrix.elements;
    if(!camera.isPerspectiveCamera||p[8]||p[9])return true;
    const m=this.#clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
      .multiply(this.matrix).elements;
    let l=Infinity,r=-Infinity,b=Infinity,t=-Infinity,behind=0,near=false;
    const scale=this.#flip?-.5:.5;
    for(let i=0;i<4;i++){
      const x=(i&1)?this.#x:-this.#x,y=(i&2)?this.#y:-this.#y;
      const w=m[3]*x+m[7]*y+m[15];
      if(!(w>camera.near)){
        near=true;if(w<=0)behind++;
        continue
      }
      const u=.5+scale*(m[0]*x+m[4]*y+m[12])/w;
      const v=.5+.5*(m[1]*x+m[5]*y+m[13])/w;
      l=Math.min(l,u);r=Math.max(r,u);b=Math.min(b,v);t=Math.max(t,v)
    }
    if(behind===4)return false;
    // Dividing by W is unsafe across the eye plane. At a crossing the
    // opening may cover the entire image even if all corners are outside.
    if(near||!Number.isFinite(l+r+b+t))return true;
    if(l>1||r<0||b>1||t<0)return false;
    l=Math.max(0,Math.floor(width*(l-this.#dx))-this.#border);
    r=Math.min(width,Math.ceil(width*(r+this.#dx))+this.#border);
    b=Math.max(0,Math.floor(height*(b-this.#dy))-this.#border);
    t=Math.min(rows,Math.ceil(height*(t+this.#dy))+this.#border);
    if(r<=l||t<=b)return false;
    out.set(l,b,r-l,t-b);return true
  }
}
