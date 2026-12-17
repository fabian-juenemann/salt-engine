import {Vector3 as V} from 'three';
import {clamp,lerp} from '../engine/math.js';
import {strandRandom} from '../engine/locks.js';
import {Fibres} from '../engine/fibres.js';
import {SurfacePins} from '../engine/skin-pins.js';

import {scalp} from './scalp.js';

export function groom(g,light,{count=6200,msaa=true,cut='swept'}={}){
  const cap=scalp(g,light,{count,msaa,cut});
  const r=strandRandom(23719),p=g.attributes.position.array;
  const P=new V(),t=new V(),N=new V(),B=new V();
  const browCount=msaa?876:692,lashCount=msaa?148:109,lowerCount=53;
  const brow=new Fibres(light,{count:2*(browCount+lashCount+lowerCount),segments:4,msaa,minPixels:1.596,gloss:.18,clumps:false,dark:[.012,.0036,.0023],lightest:[.068,.022,.009]});
  // A 4 mm bin limits the attachment search to triangles over this part
  // of a brow. Pad the bounds more than the barycentric edge tolerance.
  // Subpixel coverage over opaque skin. Lashes and eyebrow strands have
  // similar tones, so their order has a negligible effect on the result.
  brow.material.transparent=true;brow.material.depthWrite=false;
  brow.material.alphaToCoverage=false;brow.material.defines.COVERAGE=1;
  brow.material.forceSinglePass=true;brow.renderOrder=2;
  const {root,guide}=brow.geometry.attributes;
  const pins=new SurfacePins(g,root,{
    guide,trackVersion:true,area:[-.064,1.636,.064,1.668],minDepth:.038,lift:.00026,
    accept:i=>p[3*i+1]>=1.609&&p[3*i+1]<=1.69&&p[3*i+2]>=.028
  });
  // The actual lids have several folds above the lash line. Bind to the
  // moving margin, since a frontal ray would land on the wrong fold.
  const upper=[2864,2957,2967,3307,3105,3302,3119,3295,3038,3300,3109,3306];
  const lower=[2868,3152,2976,3148,3058,3039,3017,3169];
  for(const s of [-1,1]){
    for(let i=0;i<browCount;i++){
      const q=r(),x=s*(.012+.042*q),mid=1.6482+.0054*Math.sin(q*2.83)-.0023*q+.00061*s;
      const group=Math.sin(38*q+s)*.00031;
      const y=mid+group+((r()+r())*.39+r()*.22-.5)*(.0115-.006*q);
      if(!pins.project(x,y,P))continue;
      P.z+=.00002;
      const len=.0033+.0038*r(),dx=lerp(.19,1,clamp(q*2.72))*s;
      t.set(dx,.88-q*.985+(r()-.5)*.51,.22-.61*q).normalize().multiplyScalar(len);
      B.set(.00115*s,-.00165,-.00059);
      N.set(s*q*.37,.05,1);
      brow.set(pins.count-1,P,t,B,N,.000197+r()*.000216,0,0,r())
    }
    function fringe(rim,count,top){
      const offset=s<0?3322:0;
      for(let i=0;i<count;i++){
        const q=.028+.946*(i+r())/count;
        const h=q*(rim.length-1),k=Math.floor(h),u=h-k;
        pins.edge(rim[k]+offset,rim[k+1]+offset,u,P);
        const full=.52+.48*Math.sin(Math.PI*q);
        const length=(top?.0051:.00285)*(.72+.56*r())*full;
        const curl=top?1.25:-.96;
        const spread=(q-.32)*1.32+(r()-.5)*.34+.055*Math.sin(61*q);
        t.set(s*spread,(top?-.087:-.47)+(r()-.5)*.23,1).normalize().multiplyScalar(length);
        t.z*=1.095;
        B.set(s*(q-.43)*.38,curl*(.24+.32*r()),-.19).multiplyScalar(length);
        N.set(s*(q-.42)*.93,curl*.26,1).normalize();
        if(top)pins.hinge(t.y,t.z);
        brow.set(pins.count-1,P,t,B,N,(top?.000219:.000097)*(.78+.69*r()),0,0,r()*.58)
      }
    }
    fringe(upper,lashCount,true);fringe(lower,lowerCount,false);
  }
  pins.seal();
  brow.geometry.instanceCount=pins.count;brow.commit();
  return {cap,brow,refresh:(blink=0)=>pins.update(blink*.72)}
}
