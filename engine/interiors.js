import {Color,Vector2} from 'three';
import {clamp} from './math.js';

// Interior mapping adapted from Three Interior Plane by Emirhan Yener and
// Three-Fenestra by Edgar Perez (both MIT, see NOTICE.txt). A pane covers
// UV 0..1. Depth is in metres. The room stays fixed behind its own glass,
// including for mirrors, instancing, an animated parent and orthographic views.
const common=`
uniform float roomSeed,roomRatio,roomDepth,roomPower;
uniform vec2 roomSize;
uniform vec3 roomWarm,roomCool;
varying highp vec3 roomRay;
flat varying highp vec3 roomGlow;
flat varying highp vec2 roomKey;
`;
const v=common+`
float imHash(vec3 p,float seed){
  p=fract(p*.3183099+vec3(.1,.2,.3)+seed);
  p*=17.;
  return fract(p.x*p.y*p.z*(p.x+p.y+p.z));
}
`;
const world=`
  mat4 pane=modelMatrix;
  vec3 id=vec3(roomSeed);
  #ifdef USE_INSTANCING
    pane*=instanceMatrix;id+=instanceMatrix[3].xyz;
  #endif
  vec3 dx=pane[0].xyz*roomSize.x,dy=pane[1].xyz*roomSize.y;
  vec3 ray=isOrthographic?-vec3(viewMatrix[0].z,viewMatrix[1].z,viewMatrix[2].z):worldPos-cameraPosition;
  // Dual basis, so nonuniform parent scales and skew don't change the pane.
  vec3 bn=cross(dx,dy);vec3 dir=bn/max(1.e-16,dot(bn,bn));
  worldNormal=normalize(bn)*(dot(bn,worldNormal)<0.?-1.:1.);
  roomRay=vec3(dot(ray,cross(dy,dir)),dot(ray,cross(dir,dx)),-dot(ray,worldNormal)/roomDepth);
  vec2 pick=vec2(imHash(id,3.71),imHash(id,9.27));
  roomKey=vec2(imHash(id,5.43),pick.y);
  float lit=smoothstep(.94*pick.x,.94*pick.x+.06,roomRatio);
  roomGlow=mix(roomWarm,roomCool,step(.78,pick.y))*(.62+roomKey.x*.73)*lit*roomPower;
`;
// Only one division is needed for the exit distance. Comparing fractions
// before division avoids 0/0 at exactly parallel panes or on their edges.
const f=common+`
vec3 interiorHit(vec2 o,vec3 d){
  vec2 r=mix(o,1.-o,step(vec2(0.),d.xy));
  float h=1.,k=max(1.e-8,d.z);
  if(r.x*k<h*abs(d.x)){h=r.x;k=abs(d.x);}
  if(r.y*k<h*abs(d.y)){h=r.y;k=abs(d.y);}
  return clamp(vec3(o,0.)+d*(h/k),0.,1.);
}
float imStroke(vec2 delta,vec2 size,float feather){
  vec2 s=abs(delta)-size;
  return 1.-smoothstep(-feather,feather,max(s.x,s.y));
}
`;
const builtIn=`
  vec2 wall=hit.xy-.5;
  // Distance to the next surface, also defined when we see a side wall.
  vec3 edge=vec3(.5-abs(wall),1.-hit.z);
  float joint=min(max(edge.x,edge.y),max(edge.z,min(edge.x,edge.y)));
  vec3 paint=mix(vec3(.81,.75,.66),vec3(.56,.71,.72),roomKey.y);
  float floorMask=1.-smoothstep(.0,.018+feather,hit.y);
  float ceiling=smoothstep(.965-feather,1.,hit.y);
  paint*=mix(1.-.72*floorMask,1.43,ceiling);
  paint*=.56+.44*smoothstep(0.,.11,joint);
  vec2 art=wall-vec2((roomKey.y-.5)*.358,.028+.086*roomKey.x);
  float picture=imStroke(art,vec2(.22,.158),feather);
  paint*=1.-picture*.78+imStroke(art,vec2(.195,.135),feather)*.48;
  float light=dot(wall-vec2(.0,.23),wall-vec2(.0,.23));
  vec3 radiance=paint*(vec3(.035,.05,.058)*saltDay*(1.14-.69*hit.z)
    +roomGlow*(.082+.052/(.09+light)));
  // A second layer, clipped to the room on all four sides.
  float z=.38+.25*roomKey.x;
  vec2 at=o+roomRay.xy*(z/max(roomRay.z,1.e-6));
  if(roomKey.x<.49)at.x=1.-at.x;
  float valid=smoothstep(z,z+.012,hit.z);
  vec2 lamp=at-vec2(.329+.337*roomKey.y,.668+.139*roomKey.x);
  float shade=imStroke(lamp,vec2(.115-.48*lamp.y,.061),feather);
  float cable=imStroke(lamp-vec2(0.,.18),vec2(.004,.14),feather);
  float desk=imStroke(at-vec2(.58,.176),vec2(.39,.11),feather);
  float chair=imStroke(at-vec2(.75-.39*roomKey.y,.236),vec2(.117,.173),feather);
  float shelf=imStroke(at-vec2(.22,.38),vec2(.128,.012),feather);
  radiance*=1.-.83*valid*max(max(desk,chair),max(shelf,cable*step(.29,roomKey.x)));
  radiance=mix(radiance,vec3(.045)*saltDay+roomGlow*3.1,valid*shade*step(.29,roomKey.x));
  float folds=1.-smoothstep(.043+.2*roomKey.x-feather,.067+.2*roomKey.x+feather,min(o.x,1.-o.x));
  float fabric=.7+.3*cos(o.x*111.)*detail;
  radiance=mix(radiance,(roomGlow*.52+.088*saltDay)*fabric,folds*.85);
`;

// Perspective room atlas. Only use aligned mip levels. At each level
// shrink its sampling rectangle by half a texel. Blend the two levels explicitly
// near a tile edge, where a single shared inset would jump at integer LOD.
const atlasCode=`
  float focal=roomScale/(1.-roomScale);
  vec2 projected=.5+(hit.xy-.5)*(focal/(focal+hit.z));
  vec2 resolution=vec2(textureSize(roomAtlas,0))/roomGrid;
  vec2 span=fwidth(projected)*resolution;
  float level=clamp(log2(max(max(span.x,span.y),1.)),0.,roomLast);
  float lastCell=roomGrid.x*roomGrid.y-1.;
  float index=min(floor(roomKey.y*(lastCell+1.)),lastCell);
  vec2 slot=vec2(mod(index,roomGrid.x),roomGrid.y-1.-floor(index/roomGrid.x));
  vec2 margin=.501*exp2(floor(level))/resolution;
  vec2 pad=min(vec2(.5),margin*2.);
  vec2 uvA=clamp(projected,min(margin,vec2(.5)),max(vec2(.5),1.-margin));
  vec2 uvB=clamp(projected,pad,1.-pad);
  vec3 radiance;
  if(any(notEqual(uvA,uvB))&&fract(level)>.001){
    vec3 a=textureLod(roomAtlas,(slot+uvA)/roomGrid,floor(level)).rgb;
    vec3 b=textureLod(roomAtlas,(slot+uvB)/roomGrid,ceil(level)).rgb;
    radiance=mix(a,b,fract(level));
  }else{
    radiance=textureLod(roomAtlas,(slot+uvA)/roomGrid,level).rgb;
  }
  radiance*=.135*saltDay+roomGlow;
`;
const atlasHeader=`
uniform vec2 roomGrid;
uniform float roomScale,roomLast;
uniform sampler2D roomAtlas;
`;
function interiorCode(atlas){
  return `
  vec2 o=clamp(vUV,0.,1.);
  vec2 foot=fwidth(vUV);
  float feather=max(.0004,.56*max(foot.x,foot.y));
  float detail=1.-smoothstep(.043,.124,feather);
  vec3 through=.029*vec3(.69,.85,.96)*saltDay+.23*roomGlow;
  `+(atlas?'{':'if(detail>0.){')+`
    vec3 hit=interiorHit(o,roomRay);
    `+(atlas?atlasCode:builtIn)+`
    through=mix(through,radiance,detail);
  }
  color+=through*(1.-edgeF)*vTint;
  `
}
const slot=value=>({value});
function positive(x){return x>0&&Number.isFinite(x)}
export class InteriorRooms{
  constructor(lighting,{depth=2.7,size=[1,1],warm=0xffc080,cool=0xd4eaff,seed=1,
    power=1,lit=.4,atlas=null,grid=[1,1],backScale=.46,...surface}={}){
    if(!(positive(depth)&&positive(size[0])&&positive(size[1])&&Number.isFinite(seed)&&
      Number.isFinite(power)&&power>=0&&Number.isFinite(lit)))throw RangeError('Bad room dimensions or light');
    const uniforms={...surface.uniforms,roomSize:slot(new Vector2(...size)),roomDepth:slot(depth),
      roomWarm:slot(new Color(warm)),roomCool:slot(new Color(cool)),roomSeed:slot(seed),
      roomRatio:slot(clamp(lit)),roomPower:slot(power)};
    if(atlas){
      const w=atlas.image?.width/grid[0],h=atlas.image?.height/grid[1];
      if(!(atlas.isTexture&&!atlas.isCubeTexture&&(!atlas.isDataTexture||atlas.image.data)&&backScale>0&&backScale<1&&[w,h,grid[0],grid[1]].every(x=>Number.isSafeInteger(x)&&x>0)))
        throw RangeError('Load a complete atlas with equal, integral cells first');
      let last=0;
      if(atlas.generateMipmaps)while(last<15&&w%2**(last+1)===0&&h%2**(last+1)===0)last++;
      Object.assign(uniforms,{roomGrid:slot(new Vector2(...grid)),roomScale:slot(backScale),
        roomAtlas:slot(atlas),roomLast:slot(last)})
    }
    this.material=lighting.surface({name:'Interior glass',color:0x0d1520,roughness:.14,
      reflection:1.75,wet:false,...surface,uniforms,
      vertexHeader:v+(surface.vertexHeader||''),world:world+(surface.world||''),
      fragmentHeader:f+(atlas?atlasHeader:'')+(surface.fragmentHeader||''),
      shade:'{'+interiorCode(atlas)+'}'+(surface.shade||'')})
  }
  get lit(){return this.material.uniforms.roomRatio.value}
  set lit(v){
    if(!Number.isFinite(v))throw RangeError('Nonfinite lit fraction');
    this.material.uniforms.roomRatio.value=clamp(v)
  }
  dispose(){this.material.dispose()}
}

