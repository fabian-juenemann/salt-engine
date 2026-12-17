import {Vector2,Vector4} from 'three';

const full=[0,0,1,1],spare=[];
function box(view){
  const r=view.rect??full,x=r[0],y=r[1],w=r[2],h=r[3];
  if(!(x>=0&&y>=0&&w>0&&h>0&&x+w<=1.000000001&&y+h<=1.000000001&&
       Number.isFinite(x+y+w+h)))throw RangeError('Expected normalized [left, top, width, height]');
  return r
}

// Draw in array order. Quantize shared boundaries once in physical pixels,
// including at fractional DPR. Scissors isolate color and depth clears.
export function renderViews(renderer,scene,views){
  const target=renderer.getRenderTarget();
  const face=target?renderer.getActiveCubeFace():0,mip=target?renderer.getActiveMipmapLevel():0;
  const old=spare.pop()||{viewport:new Vector4(),scissor:new Vector4(),size:new Vector2()};
  renderer.getViewport(old.viewport);renderer.getScissor(old.scissor);
  const test=renderer.getScissorTest(),clear=renderer.autoClear;
  const ratio=target?1:renderer.getPixelRatio(),size=renderer.getDrawingBufferSize(old.size);
  const width=target?Math.max(1,target.width>>mip):size.x,height=target?Math.max(1,target.height>>mip):size.y;
  let count=0;
  try{
    renderer.setScissorTest(true);
    for(let i=0;i<views.length;i++){
      const view=views[i];if(view.visible===false)continue;
      const r=box(view),camera=view.camera;
      const x=Math.round(width*r[0]),top=Math.round(height*r[1]);
      const w=Math.round(width*(r[0]+r[2]))-x,bottom=Math.round(height*(r[1]+r[3])),h=bottom-top;
      if(!w||!h)continue;
      renderer.setViewport(x/ratio,(height-bottom)/ratio,w/ratio,h/ratio);
      renderer.setScissor(x/ratio,(height-bottom)/ratio,w/ratio,h/ratio);
      renderer.autoClear=view.clear!==false;
      const aspect=camera.aspect,fit=view.fit!==false&&camera.isPerspectiveCamera&&aspect!==w/h;
      try{
        if(fit){camera.aspect=w/h;camera.updateProjectionMatrix()}
        renderer.render(view.scene??scene,camera);count++
      }finally{
        if(fit){camera.aspect=aspect;camera.updateProjectionMatrix()}
      }
    }
    return count
  }finally{
    renderer.autoClear=clear;
    renderer.setViewport(old.viewport);renderer.setScissor(old.scissor);renderer.setScissorTest(test);
    if(target)renderer.setRenderTarget(target,face,mip);
    spare.push(old)
  }
}

// Pointer coordinates are normalized over the entire canvas, top left first.
// Overlays win. The optional Vector2 receives local normalized device coordinates.
export function pickView(views,u,v,ndc){
  if(!(u>=0&&u<1&&v>=0&&v<1))return null;
  for(let i=views.length-1;i>=0;i--){
    const view=views[i];if(view.visible===false)continue;
    const r=box(view);
    if(u>=r[0]&&u<r[0]+r[2]&&v>=r[1]&&v<r[1]+r[3]){
      ndc?.set(2*(u-r[0])/r[2]-1,1-2*(v-r[1])/r[3]);return view
    }
  }
  return null
}
