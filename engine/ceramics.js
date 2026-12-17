import {Color,Vector2,Vector4} from 'three';
const slot=value=>({value});

// The antiderivative of a periodic joint, integrated over a pixel footprint.
// At grazing angles a subpixel joint retains its coverage instead of blinking.
const header=`
uniform vec4 saltTileSize;
uniform vec3 saltGrout;
uniform vec4 saltGlaze;
uniform vec2 saltTileOrigin;
vec2 saltJointSum(vec2 p,vec2 g){
  return floor(p)*g+min(fract(p),g);
}
`;
const coat=`
vec3 tileAxis=abs(geometricNormal);
bool tileFloor=tileAxis.y>=max(tileAxis.x,tileAxis.z);
vec3 tileU=tileFloor||tileAxis.z>tileAxis.x?vec3(1.,0.,0.):vec3(0.,0.,1.);
vec3 tileV=tileFloor?vec3(0.,0.,1.):vec3(0.,1.,0.);
vec2 tileUV=(vec2(dot(tileU,P),dot(tileV,P))-saltTileOrigin)*saltTileSize.xy;
// Different triangles can use different projection axes in one quad.
// Differentiate the continuous world position before projecting it.
vec3 tileWidth=fwidth(P);
vec2 tileSpread=max(vec2(dot(tileU,tileWidth),dot(tileV,tileWidth))*saltTileSize.xy,vec2(.0001));
tileUV.x+=mod(floor(tileUV.y)*saltGlaze.w,1.);
vec2 tileCell=floor(tileUV);
vec2 tileLocal=fract(tileUV)-.5;
vec2 tileJoint=saltTileSize.xy*saltTileSize.z;
vec2 tileBevel=max(saltTileSize.xy*saltTileSize.w,vec2(.00001));
// Subtract the common whole number of tiles before evaluating the integral.
vec2 tileDelta=tileLocal+.5+.5*tileJoint;
vec2 tileMask=(saltJointSum(tileDelta+.5*tileSpread,tileJoint)
              -saltJointSum(tileDelta-.5*tileSpread,tileJoint))/tileSpread;
float tileFace=clamp((1.-tileMask.x)*(1.-tileMask.y),0.,1.);
vec2 tileEdge=.5-.5*tileJoint-abs(tileLocal);
vec2 tileFade=1.-smoothstep(vec2(.08),vec2(.55),tileSpread);
vec2 tileCoverage=min(vec2(1.),(2.*tileBevel)/tileSpread);
vec2 tileSlope=(1.-smoothstep(vec2(.0),tileBevel,tileEdge))*sign(tileLocal);
float tileClose=tileFade.x*tileFade.y;
float tileNoise=(noiseAt((tileCell+.5)/128.)-.5)*tileClose;
tileSlope=(tileSlope*tileCoverage*saltGlaze.y+tileLocal*saltGlaze.z)*tileFace*tileFade;
N=normalize(N+tileU*tileSlope.x+tileV*tileSlope.y);
base=mix(saltGrout,base*(1.+tileNoise*saltGlaze.x),tileFace);
rough=mix(.82,rough+.095*tileNoise,tileFace);
ao*=.79+.21*tileFace;
`;
export function ceramicTiles(options={},{
  size=[.15,.15],origin=[0,0],joint=.0035,bevel=.004,grout=0x757665,
  variation=.17,slope=.37,bow=.033,stagger=0
}={}){
  if(size?.length!==2||origin?.length!==2||![...size,...origin,joint,bevel,variation,slope,bow,stagger].every(Number.isFinite)||
    !(Math.min(...size)>0&&joint>=0&&bevel>=0&&joint+2*bevel<Math.min(...size))||
    variation<0||variation>2||slope<0||slope>4||Math.abs(bow)>2||stagger<0||stagger>1)
    throw RangeError('Bad tile dimensions or glaze parameters');
  return {roughness:.22,...options,
    uniforms:{...options.uniforms,saltTileSize:slot(new Vector4(1/size[0],1/size[1],joint,bevel)),
      saltGlaze:slot(new Vector4(variation,slope,bow,stagger)),saltTileOrigin:slot(new Vector2(...origin)),
      saltGrout:slot(new Color(grout))},
    fragmentHeader:header+(options.fragmentHeader||''),coat:coat+(options.coat||'')}
}
