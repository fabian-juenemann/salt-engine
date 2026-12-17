// Spend a fixed pixel budget at the viewport's aspect ratio. Even sizes work
// with video encoders and half-resolution passes. Keep logical pointer units.
export const FULL_HD=1920*1080;
export function fitPixels(width,height,pixels=FULL_HD,maxEdge=4096){
  if(![width,height,pixels,maxEdge].every(Number.isFinite)||width<=0||height<=0||
     !Number.isSafeInteger(pixels)||pixels<4||!Number.isSafeInteger(maxEdge)||maxEdge<2||maxEdge>32768)
    throw new RangeError('Expected positive viewport dimensions and a usable pixel budget');
  const portrait=height>width;
  const ratio=portrait?height/width:width/height;
  const even=x=>2*Math.max(1,Math.floor(x/2+1e-8));
  let w=even(Math.min(maxEdge,Math.sqrt(pixels*ratio),pixels/2));
  let h=even(Math.min(w/ratio,pixels/w));
  // Try the other rounding direction. Pick the most pixels while keeping
  // both dimensions within two pixels of the aspect-preserving solution.
  const h2=even(Math.min(maxEdge/ratio,Math.sqrt(pixels/ratio)));
  const w2=even(Math.min(maxEdge,h2*ratio,pixels/h2));
  if(w2*h2>w*h&&w2*h2<=pixels){w=w2;h=h2}
  if(w*h>pixels)h=even(pixels/w);
  return portrait?[h,w]:[w,h]
}
