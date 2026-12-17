import {Color,DoubleSide,Vector2,Vector4} from 'three';
import {InteriorRooms} from './interiors.js';

// Reuse InteriorRooms' MIT-derived ray, room intersection, light variation and
// lifetime. The surface adapter substitutes the room decoration at assembly,
// without inspecting generated shader text. See NOTICE.txt and docs/window-depth.md.
const header=`
uniform vec4 wdPane;
`;

// A box projected along the current ray covers a rectangle swept by g*2*r.z.
// Its only separating axes are X, Y and the perpendicular to the sweep.
// No division by a ray component, even at grazing incidence. The third channel
// shades the entry face. All furniture boxes are contained in the room and
// composed in back-to-front order, so the room exit need not be retested.
const solid=`
vec4 wdBox(vec2 o,vec2 g,vec3 c,vec3 r,float aa){
  vec2 p=o+g*c.z-c.xy;
  vec2 span=g*r.z;
  vec2 a=abs(p)-r.xy-abs(span);
  vec2 w=abs(g);
  float den=max(1.e-8,w.x+w.y);
  float slant=den>1.e-8?(abs(dot(o-c.xy,vec2(g.y,-g.x)))-dot(r.xy,w.yx))/den:-1.;
  float cover=1.-smoothstep(-aa,aa,max(slant,max(a.x,a.y)));
  vec2 front=p-span;
  float face=imStroke(front,r.xy,aa);
  vec2 gap=-sign(g)*front-r.xy;
  float horiz=smoothstep(-aa*den,aa*den,gap.y*w.x-gap.x*w.y);
  float light=mix(mix(.51,g.y<0.?1.62:.28,horiz),1.,face);
  return vec4(front,light,cover);
}
`;

const shell=`
  vec3 edges=min(hit,1.-hit);
  float joint=min(max(edges.x,edges.y),max(edges.z,min(edges.x,edges.y)));
  float aoWall=.46+.54*smoothstep(0.,.126,joint);
  float ceiling=smoothstep(.979-aa,1.,hit.y);
  float wood=1.-smoothstep(.028,.062+aa,hit.y);
  vec3 wall=mix(vec3(.828,.753,.62),vec3(.39,.618,.592),key.y);
  wall=mix(wall,vec3(.97,.91,.802),ceiling);
  wall=mix(wall,vec3(.232,.135,.086),wood);
  vec3 delta=hit-lamp;
  float pool=.082/(.042+dot(delta,delta));
  // The pendant rim masks grazing light. Its openings cast two soft pools.
  float cone=smoothstep(-.034,.046,delta.y*delta.y-.408*dot(delta.xz,delta.xz));
  vec3 light=day*(1.28-.76*hit.z)+roomGlow*(.104+pool*(.33+1.24*cone));
  vec3 sceneLight=aoWall*light*wall;
`;
const wallArt=`
  // A mat and a picture on the back wall. Wainscoting wraps to the sides.
  vec2 art=hit.xy-vec2(.304,.556+.06*key.y);
  float frame=imStroke(art,vec2(.171,.126),aa);
  float matting=imStroke(art,vec2(.158,.113),aa);
  float printMask=imStroke(art,vec2(.132,.088),aa);
  vec3 ink=mix(vec3(.145,.254,.283),vec3(.672,.367,.12),smoothstep(-aa,aa,.016-.27*art.x-art.y));
  sceneLight=mix(sceneLight,light*(.081+.626*matting),frame);
  sceneLight=mix(sceneLight,ink*light,printMask);
  sceneLight*=1.-.33*(1.-smoothstep(.002,.011+aa,abs(hit.y-.915)));
  sceneLight*=.79+.21*smoothstep(.244-aa,.272+aa,hit.y);
`;
const rackDetail=`
  // Fade repeating lines before the sampling rate drops below two pixels.
  vec2 contact=abs(hit.xy-cabCenter.xy)-cabSize.xy;
  float corner=1.-smoothstep(-.024,.075,max(contact.x,contact.y));
  sceneLight*=1.-.54*corner*smoothstep(.847,.99,hit.z);
  vec2 cell=cab.xy*vec2(17.,6.)+vec2(.5,.4);
  vec2 f=fract(cell);
  float h=fract(floor(cell.x)*.632+floor(cell.y)*.27+key.y);
  float shelf=1.-smoothstep(.049,.084+aa*4.,abs(f.y-.069));
  float spines=imStroke(f-vec2(.5,.366+h*.118),vec2(.39,.21+h*.117),aa*9.);
  float resolved=1.-smoothstep(.005,.032,aa);
  vec3 cloth=mix(vec3(.046,.13,.115),vec3(.43,.139,.034),h);
  vec3 library=mix(vec3(.054,.034,.017),cloth,spines)+shelf*vec3(.49,.327,.134);
  float inset=imStroke(cab.xy,cabSize.xy-.018,aa);
  oak=mix(oak,mix(vec3(.172,.084,.041),library,resolved),inset);
`;
const desk=`
  vec4 seat=wdBox(o,g,vec3(.39+.22*key.x,.209,.583),vec3(.093,.195,.026),aa);
  vec3 clothBack=mix(vec3(.21,.037,.021),vec3(.047,.105,.115),key.y);
  sceneLight=mix(sceneLight,clothBack*seat.z*fill,seat.w);
  vec4 table=wdBox(o,g,vec3(.463,.281,.314),vec3(.323,.019,.098),aa);
  sceneLight=mix(sceneLight,vec3(.289,.137,.063)*table.z*fill,table.w);
  vec2 legs=o+g*.27-vec2(.463,.13);
  float posts=imStroke(vec2(abs(legs.x)-.27,legs.y),vec2(.013,.133),aa);
  sceneLight=mix(sceneLight,fill*.073,posts);
`;
const counter=`
  vec4 counter=wdBox(o,g,vec3(.52,.163,.243),vec3(.361,.154,.092),aa);
  float rib=abs(fract(counter.x*24.+.5)-.5);
  float jointLine=(1.-smoothstep(.02,.076+aa*9.,rib))*(1.-smoothstep(.007,.03,aa));
  vec3 oakTrim=vec3(.196,.087,.033)*counter.z*fill*(1.-jointLine*.52);
  sceneLight=mix(sceneLight,oakTrim,counter.w);
  vec4 top=wdBox(o,g,vec3(.517,.325,.243),vec3(.381,.013,.105),aa);
  sceneLight=mix(sceneLight,vec3(.52,.421,.295)*top.z*fill,top.w);
  vec4 till=wdBox(o,g,vec3(.72,.384,.26),vec3(.064,.046,.039),aa);
  sceneLight=mix(sceneLight,fill*.072*till.z,till.w);
`;
const pendant=`
  vec2 cord=o+g*lamp.z-lamp.xy;
  float before=smoothstep(lamp.z,lamp.z+.016,hit.z);
  float dropWire=.5*(1.-lamp.y);
  float wire=imStroke(cord-vec2(0.,dropWire),vec2(.0038,dropWire),aa);
  vec2 profile=cord*vec2(1.,1.16);
  float shade=imStroke(profile,vec2(.081-.43*profile.y,.046),aa);
  float rim=imStroke(profile+vec2(0.,.038),vec2(.094,.007),aa);
  vec3 silk=day*.675+roomGlow*(1.86+1.6*rim);
  sceneLight=mix(sceneLight,sceneLight*.237,wire*before);
  sceneLight=mix(sceneLight,silk,shade*before);
`;
const curtains=`
  float pleat=min(glassUV.x,1.-glassUV.x);
  float opened=.03+.207*fract(key.x*7.367);
  float hem=1.-smoothstep(opened-fw,opened+fw,pleat);
  float pattern=cos((glassUV.x+.007*glassUV.y)*139.);
  float folds=.79+.214*pattern*(1.-smoothstep(.005,.027,fw));
  vec3 linen=day*.831+roomGlow*.418;
  float hangs=step(fract(key.y*17.27),wdCurtains);
  sceneLight=mix(sceneLight,linen*folds,.91*hem*hangs);
`;
const blinds=`
  float drop=.157+.607*fract(key.y*5.979);
  float blind=smoothstep(drop-fw,drop+fw,glassUV.y);
  float waves=fract(glassUV.y*25.);
  float slat=1.-smoothstep(.25,.36+fw*5.,abs(waves-.5));
  float avgSlat=mix(slat,.61,smoothstep(.006,.026,fw));
  float lowered=step(fract(key.x*13.73),wdBlinds);
  sceneLight=mix(sceneLight,(day*.691+roomGlow*.161),blind*lowered*avgSlat);
`;

// Optional, author-supplied rectangular bounds. Three packed vec4 slots per
// item keep the shader identical when a recipe changes its furniture count.
const limit=16,sides=['+x','-x','+z','-z'];
const boxHeader=`
uniform highp vec4 wdBoxes[`+limit*3+`];
uniform int wdCount;
uniform vec2 wdBand;
`;
const arranged=`
  if(max(o.y,hit.y)+aa>=wdBand.x&&min(o.y,hit.y)-aa<=wdBand.y){
    vec2 inv=sign(g)/max(abs(g),vec2(1.e-8));
    float nearest=1.;
    for(int i=0;i<wdCount;i++){
      vec4 c=wdBoxes[i*3];
      vec3 r=wdBoxes[i*3+1].xyz;
      vec2 zNear=(c.xy-o)*inv-r.xy*abs(inv);
      float z=max(c.z-r.z,max(zNear.x,zNear.y));
      if(z>nearest)continue;
      vec4 item=wdBox(o,g,c.xyz,r,aa);
      vec3 surface=wdBoxes[i*3+2].rgb;
      vec3 fill=day*(1.12-.46*z)+roomGlow*.418;
      sceneLight=mix(sceneLight,surface*(fill*item.z+c.w),item.w);
      if(item.w>=.5)nearest=z;
    }
  }
`;
const cubeWall=`
  vec3 hit=interiorHit(o,roomRay);
  // One derivative-filtered, box-projected lookup. WebGL cube targets and
  // image cubes use opposite horizontal conventions in Three.
  vec3 shell=texture(wdCube,(hit-.5)*wdScale).rgb;
  vec3 sceneLight=shell*(1.25*day+roomGlow);
`;
function scene(shop,lean,furniture){
  if(furniture)return `
  vec3 hit=interiorHit(o,roomRay);
  vec3 lamp=vec3(.5,.749,.5);
  `+shell+(furniture.length?arranged:'');
  const rack=shop?'vec3(.497,.381,.905)':'vec3(.763,.375,.906)';
  const size=shop?'vec3(.418,.368,.087)':'vec3(.146,.366,.083)';
  return `
  if(key.x<.5){o.x=1.-o.x;g.x=-g.x;}
  vec3 hit=interiorHit(o,vec3(g,1.));
  vec3 lamp=vec3(.413+.213*key.y,.689+.117*key.x,.418+.102*key.y);
  `+shell+(lean||shop?'':wallArt)+`
  vec3 fill=day*1.14+roomGlow*.448;
  vec3 cabSize=`+size+`;
  vec3 cabCenter=`+rack+`;
  vec4 cab=wdBox(o,g,cabCenter,cabSize,aa);
  vec3 oak=vec3(.226,.101,.056);
  `+(lean?'':rackDetail)+`
  sceneLight=mix(sceneLight,fill*oak*cab.z,cab.w);
  `+(shop?counter:desk)+pendant
}
function paneCode({shop,cube,lean,clear,drape,slats,furniture}){
  // UV derivatives precede any per-fragment branches. In very small windows,
  // keep the same light state while geometry converges to a diffuse average.
  const blend=clear?'(gl_FrontFacing?wdBlend:0.)':'1.';
  const far=lean?'smoothstep(.021,.072,fw)':'smoothstep(.041,.114,fw)';
  return `{
  vec2 glassUV=clamp(vUV,0.,1.);
  vec2 footprint=fwidth(vUV);
  float fw=max(.0004,.61*max(footprint.x,footprint.y));
  float detail=1.-`+far+`;
  float blendRoom=`+blend+`;
  vec2 key=roomKey;
  vec3 day=vec3(.136,.17,.197)*saltDay*(1.-.33*saltCloud);
  vec3 through=(day*.479+roomGlow*.242);
  `+(cube?'{':'if(detail*blendRoom>0.){')+`
    vec2 o=wdPane.xy+glassUV*wdPane.zw;
    vec2 g=roomRay.xy/max(roomRay.z,1.e-7);
    float aa=max(.00042,fw*max(wdPane.z,wdPane.w));
    `+(cube?cubeWall:scene(shop,lean,furniture))+(drape?curtains:'')+(slats?blinds:'')+`
    through=mix(through,sceneLight,detail);
  }
  color+=through*(1.-edgeF)*vTint*blendRoom;
  `+(clear?`
  // Retain the already shaded glass reflection in a standard alpha blend.
  float paneOpacity=.044+.956*max(edgeF.r,max(edgeF.g,edgeF.b));
  alpha=mix(paneOpacity,1.,blendRoom);
  color/=alpha;
  `:'')+`
  }
  `
}

function vector(v,size){
  return Array.isArray(v)&&v.length===size&&Array.from(v).every(x=>Number.isFinite(x)&&Number.isFinite(Math.fround(x)))
}
function ratio(x,name){
  if(typeof x==='boolean')return Number(x);
  if(!Number.isFinite(x)||x<0||x>1)throw RangeError(name+' must be a fraction from 0 to 1');
  return x
}

function packFurniture(list,slots){
  if(!Array.isArray(list)||list.length>limit)throw RangeError('furniture needs at most '+limit+' boxes');
  if(!list.length)return;
  const data=new Float32Array(limit*12),tint=new Color();
  let bottom=1,top=0;
  for(let i=0;i<list.length;i++){
    const {at,size,color=0x875e41,emission=0}=list[i]??{};
    const bad=key=>{throw RangeError('furniture['+i+'].'+key+' is invalid')};
    if(!vector(at,3))bad('at');
    if(!vector(size,3))bad('size');
    for(let k=0;k<3;k++){
      const radius=.5*size[k];
      if(!(Math.fround(radius)>0))bad('size');
      if(at[k]<radius-1.e-6||at[k]>1-radius+1.e-6)bad('at');
      data[i*12+k]=at[k];data[i*12+4+k]=radius
    }
    if(!Number.isFinite(emission)||!Number.isFinite(Math.fround(emission))||emission<0)bad('emission');
    if(!(Number.isInteger(color)&&color>=0&&color<=0xffffff)&&
       !(typeof color==='string'&&/^#[a-fA-F0-9]{6}$/.test(color)))bad('color');
    tint.set(color).toArray(data,i*12+8);data[i*12+3]=emission;
    bottom=Math.min(bottom,at[1]-size[1]*.5);top=Math.max(top,at[1]+size[1]*.5)
  }
  slots.wdBoxes={value:data};slots.wdCount={value:list.length};slots.wdBand={value:new Vector2(bottom,top)}
}

export class WindowDepth extends InteriorRooms{
  constructor(lighting,{preset='home',size=[1,1],lean=false,cube=null,clear=null,furniture=null,
    aperture=preset==='shop'?[.064,.132,.872,.746]:[.255,.227,.49,.643],
    curtains=preset==='shop'||cube?0:.72,blinds=preset==='shop'||cube?0:.24,
    vertexHeader='',world='',fragmentHeader='',shade='',uniforms,atlas,...surface}={}){
    const shop=preset==='shop';
    // A placement may be spread into options. Apply its wall direction via
    // mesh yaw and leave numeric face-culling settings to Three.
    if(typeof surface.side==='string'){
      if(!sides.includes(surface.side))throw TypeError('Invalid wall side');
      delete surface.side
    }
    if(!shop&&preset!=='home')throw RangeError("preset must be 'home' or 'shop'");
    if(typeof lean!=='boolean')throw TypeError('lean must be a boolean');
    if(atlas!=null)throw TypeError('Use InteriorRooms for 2D room atlases');
    if(cube!==null&&cube?.isCubeTexture!==true)throw TypeError('cube must be a CubeTexture');
    if(!vector(aperture,4))throw RangeError('aperture needs [left,bottom,width,height]');
    const [x,y,w,h]=aperture;
    if(x<0||y<0||w<=0||h<=0||x+w>1||y+h>1||Math.fround(w)===0||Math.fround(h)===0)
      throw RangeError('aperture must be inside the front wall');
    if(!vector(size,2)||size.some(v=>Math.fround(v)<=0))throw RangeError('size needs positive [width,height]');
    if(surface.depth!==undefined&&(!Number.isFinite(surface.depth)||!Number.isFinite(Math.fround(surface.depth))||Math.fround(surface.depth)<=0))
      throw RangeError('depth needs a positive shader value');
    for(const k of ['power','seed'])if(surface[k]!==undefined&&(!Number.isFinite(surface[k])||!Number.isFinite(Math.fround(surface[k]))))
      throw RangeError(k+' exceeds shader range');
    const room=[size[0]/w,size[1]/h];
    if(!vector(room,2))throw RangeError('Room size exceeds shader range');
    if(clear!==null&&(!vector(clear,2)||clear[0]<0||Math.fround(clear[1])<=Math.fround(clear[0])))
      throw RangeError('clear needs [near,far] with 0 <= near < far');
    const drape=ratio(curtains,'curtains'),slats=ratio(blinds,'blinds');
    const slots={...uniforms,wdPane:{value:new Vector4(...aperture)}};
    let vary='',vertex='',declarations=header+(cube||furniture?.length===0?'':solid),setup='';
    if(furniture!==null){
      if(cube)throw TypeError('Choose cube or furniture');
      packFurniture(furniture,slots);
      if(furniture.length)declarations+=boxHeader
    }
    if(drape){slots.wdCurtains={value:drape};declarations+='uniform float wdCurtains;\n'}
    if(slats){slots.wdBlinds={value:slats};declarations+='uniform float wdBlinds;\n'}
    if(cube){
      slots.wdCube={value:cube};
      vary+='flat varying highp vec3 wdScale;\n';
      declarations+='uniform highp samplerCube wdCube;\n';
      setup+='wdScale=vec3('+(cube.isRenderTargetTexture?'':'-')+'length(dx),length(dy),-roomDepth);\n'
    }
    if(clear){
      slots.wdRange={value:new Vector2(...clear)};
      vary+='flat varying highp float wdBlend;\n';
      vertex+='uniform vec2 wdRange;\n';
      setup+='wdBlend=smoothstep(wdRange.x,wdRange.y,distance(cameraPosition,pane[3].xyz));\n';
      Object.assign(surface,{transparent:true,depthWrite:false,side:DoubleSide})
    }
    // InteriorRooms supplies the validated base, all hooks and uniforms
    // through this one surface call. Replace only the procedural paint pass.
    const decoration=paneCode({shop,cube,lean,clear,drape,slats,furniture});
    super({surface:base=>lighting.surface({...base,shade:decoration+shade})},
      {name:'Window depth',...surface,size:room,vertexHeader:vary+vertex+vertexHeader,
        uniforms:slots,world:setup+world,fragmentHeader:vary+declarations+fragmentHeader})
  }
}

// Return injection strings and uniforms for callers that compose surfaces.
// Capture the options before Lighting allocates or registers any material.
export function windowSurface(options){
  return new WindowDepth({surface:hooks=>hooks},options).material
}

// Map each exterior opening once, even when several physical panes and
// mullions share it. A clear aperture extends between floor and ceiling,
// and from the centre of the glazing to the inside of the opposite wall.
export function windowPlacements(plan){
  if(!Array.isArray(plan?.boxes)||!Array.isArray(plan?.portals))
    throw TypeError('Expected the result of compileRooms');
  const floors=new Map(),ceilings=new Map(),result=[];
  for(const b of plan.boxes){
    if(b.side==='-y'&&b.surface==='floor')floors.set(b.room,b);
    if(b.side==='+y'&&b.surface==='ceiling')ceilings.set(b.room,b)
  }
  for(let portal=0;portal<plan.portals.length;portal++){
    const p=plan.portals[portal];
    if(p.kind!=='window'||p.to!==null)continue;
    const floor=floors.get(p.room),ceiling=ceilings.get(p.room);
    if(!floor||!ceiling)throw RangeError('Window needs floor and ceiling for room '+p.room);
    const side=p.side,z=side[1]==='z',normal=z?2:0,right=2-normal,sign=side[0]==='+'?1:-1;
    const yaw=z?(sign===1?0:Math.PI):sign*Math.PI*.5;
    const level=floor.at[1]+floor.size[1]*.5;
    const width=floor.size[right],height=ceiling.at[1]-ceiling.size[1]*.5-level;
    const depth=sign*(p.at[normal]-floor.at[normal])+floor.size[normal]*.5;
    const offset=(p.at[right]-floor.at[right])*sign*(z?1:-1);
    const w=p.size[right]/width,h=p.size[1]/height;
    const left=.5*(1-w)+offset/width,bottom=(p.at[1]-level)/height-.5*h;
    if(!(depth>0&&w>0&&h>0&&left>=-1.e-6&&bottom>=-1.e-6&&left+w<=1.000001&&bottom+h<=1.000001))
      throw RangeError('Window outside room '+p.room);
    const x=Math.max(0,Math.min(1-w,left)),y=Math.max(0,Math.min(1-h,bottom));
    result.push({room:p.room,portal,side,at:[...p.at],yaw,size:[p.size[right],p.size[1]],depth,
      aperture:[x,y,Math.min(w,1-x),Math.min(h,1-y)]})
  }
  return result
}

// Preserve the orientation of world-space furniture as the observer moves
// from wall to wall. Local X runs right, local depth runs into the room.
export function windowFurniture(placement,boxes){
  const {side,at,size,aperture,depth}=placement??{};
  if(!sides.includes(side)||!vector(at,3)||!vector(size,2)||!vector(aperture,4)||
    !(size[0]>0&&size[1]>0&&aperture[2]>0&&aperture[3]>0&&Number.isFinite(depth)&&depth>0))
    throw TypeError('Expected a window placement');
  if(!Array.isArray(boxes)||boxes.length>limit)throw RangeError('Provide at most '+limit+' boxes');
  const z=side[1]==='z',normal=z?2:0,right=2-normal,sign=side[0]==='+'?1:-1;
  const [x,y,w,h]=aperture,rx=w/size[0],ry=h/size[1];
  return Array.from(boxes,(box,i)=>{
    const {at:p,size:s,color,emission}=box??{};
    if(!vector(p,3)||!vector(s,3)||s.some(v=>v<=0))throw RangeError('Invalid world box '+i);
    return {at:[x+w*.5+(p[right]-at[right])*rx*sign*(z?1:-1),y+h*.5+(p[1]-at[1])*ry,
      (at[normal]-p[normal])*sign/depth],size:[s[right]*rx,s[1]*ry,s[normal]/depth],color,emission}
  })
}
