import {freckleLayer} from '../engine/skin-detail.js'
import {lockShadows} from '../engine/locks.js'
import {sculpt} from './character.js'
import {smooth} from '../engine/math.js'

// Work in the rest pose, in millimetres. deformSurface carries tangents and
// split normals along with the new silhouette. Leave each socket and pinna
// registered to the existing cornea, wet margin and attachment data.
const bell=(a,b)=>Math.exp(-a*a-b*b)
export function stationside(p,v){
  sculpt(p,v)
  const X=v.x*1000,y=v.y*1000,z=v.z*1000,x=Math.abs(X),side=X/51
  const face=smooth(-15,33,z),lip=smooth(47,76,z)
  const arch=bell((x-52)/24,(y-1607)/16)*face
  const cheek=bell((x-35)/18,(y-1603)/15)*face
  const crease=bell((x-28)/6,(y-1573)/10)*lip
  const corner=bell((x-23)/13,(y-1569)/11)*lip
  const hollow=bell((x-52)/25,(y-1577)/24)*face
  const jaw=bell((x-46)/28,(y-1548)/29)*smooth(-48,15,z)
  const chin=bell(x/32,(y-1531)/21)*face
  const cupid=bell((x-7)/10,(y-1570)/4.3)*lip
  const pout=bell(x/18,(y-1558)/6.7)*lip
  const bridge=bell(x/12,(y-1596)/13)*lip
  const nose=bell((x-14)/9,(y-1591)/12)*lip
  const brow=bell((x-34)/24,(y-1654)/8)*face
  // Characteristic planes of the zygoma, chin and a fuller left cheek.
  v.x+=.001*(side*(.58*arch-1.64*jaw-.52*hollow-1.07*chin+5.23*corner-2.19*nose)
    +.61*cheek-.58*chin+.31*bridge)
  v.y+=.001*(.96*arch+2.18*jaw+5.23*chin+(1.37-1.72*side)*corner+1.35*brow*(.22-side)
    +.68*cupid+1.45*pout+1.59*bridge+1.32*nose)
  v.z+=.001*(.55*arch+(.83-.44*side)*cheek-.64*hollow-.89*crease-.61*corner
    +.83*pout+.62*cupid-.87*bridge-.29*nose-.54*brow)
  return v
}

// Vary oil and pigment with anatomy. The texture atlas stays on the face
// through the sparse deformation stream, including the lip folds.
export const pigment=`
  vec3 local=hairPoint*.256+forelockMin;
  vec2 faceUV=vec2(abs(mapUV.x-.5),mapUV.y);
  vec2 region=(faceUV-vec2(.102,.466))*vec2(12.,18.);
  float cheek=exp(-dot(region,region));
  vec2 undereye=(faceUV-vec2(.091,.416))*vec2(25.,48.);
  float lid=exp(-dot(undereye,undereye));
  vec2 flanks=(faceUV-vec2(.019,.478))*vec2(30.,27.);
  float nose=exp(-dot(flanks,flanks));
  vec2 mouth=(faceUV-vec2(.0,.566))*vec2(16.2,28.);
  float lip=1.-smoothstep(.19,1.,dot(mouth,mouth));
  ${freckleLayer('.91*cheek+.37*nose')}
  dye*=vec3(1.)+cheek*vec3(.068,-.077,-.064)+nose*vec3(.034,-.047,-.034);
  dye*=mix(vec3(1.),vec3(.86,.74,.77),lid);
  dye*=mix(vec3(1.),vec3(1.11,.562,.64),lip);
  vec2 mark=(mapUV-vec2(.372,.505))*vec2(1.,.94);
  dye*=1.-vec3(.68,.77,.71)*(1.-smoothstep(.0008,.00225,length(mark)));
  rough=clamp(rough-.041*cheek-.067*nose-.038*lid,.258,.65);
  rough=mix(rough,.271,lip*.79);
`
export const finish=`
  float fold=lip*(1.-smoothstep(.39,.89,abs(dot(G,V))));
  float cavity=lip*(1.-smoothstep(.43,.784,occ));
  light=mix(light,min(light,vec3(.043,.008,.006)),max(fold,cavity));
  vec3 undercoat=hemi*vec3(.024,.009,.004)+min(light*vec3(.35,.19,.12),vec3(.012,.006,.003));
  light=mix(light,undercoat,smoothstep(.72,1.,roots));
  // A damp band across the lower lip and a grazing return on the cheek.
  float wet=lip*smoothstep(.56,.582,mapUV.y);
  float glint=pow(limit(dot(N,normalize(V+mainDir))),135.);
  light+=oil*mainLux*shade*glint*(.088*wet+.027*nose+.012*cheek);
  light+=hemi*max(.0,1.-dot(V,G))*occ*cheek*.09;
  // The passing windows are broad emitters with a narrow mullion. A
  // matched highlight moves over the iris and the copper hair.
  float drift=local.x+(.37*local.y-.61)-rail.x;
  float window=rail.y*(1.-smoothstep(.017,.094,abs(drift)));
  window*=.74+.26*smoothstep(.002,.016,abs(drift-.028));
  float wrap=max(.0,dot(G,vec3(-.733,.311,.602))*.82+.18);
  light+=window*vec3(.89,.504,.239)*wrap*occ*(1.-roots)*(dye+.012*oil);
  // Bounce beneath the eye and the alar crease. Reduce sky reflection
  // under the chin, where the wool collar masks most of the hemisphere.
  light+=nose*vec3(.025,.013,.008)*occ*(1.-shade);
  light*=.41+.59*smoothstep(1.496,1.53,local.y);
  // Light through the thin rim softens the tiny shadow cast by the lobe.
  // Limit transmitted colour to a small zone behind each ear.
  float auricle=smoothstep(.047,.063,abs(local.x))
    *(1.-smoothstep(.032,.058,abs(local.y-1.602)))
    *(1.-smoothstep(.023,.052,abs(local.z+.024)));
  float wrapped=auricle*scatter*(1.-edgeVis)*max(0.,dot(edgeDir,G)*.84+.16);
  light+=dye*edgeLux*vec3(.425,.247,.181)*wrapped*occ;
  // A smile compresses the lower lid while raising the corner of the lip.
  vec2 spotUV=(faceUV-vec2(.064,.552))*vec2(71.,57.);
  float dimple=exp(-dot(spotUV,spotUV));
  float cornerLine=faceUV.x-.058-.41*(mapUV.y-.522)+2.78*sq(mapUV.y-.522);
  float crease=exp(-sq(cornerLine*174.)-sq((mapUV.y-.526)*34.));
  float ridge=exp(-sq((cornerLine-.009)*128.)-sq((mapUV.y-.522)*36.));
  float highLid=smoothstep(.093,.134,faceUV.x)*(1.-smoothstep(.137,.175,faceUV.x));
  float lines=exp(-sq((mapUV.y-.404)*91.))*highLid;
  float groove=cos((mapUV.y-.403)*978.+(faceUV.x-.12)*130.);
  light*=1.-rail.z*(dimple*.36+crease*.218-.12*ridge+lines*groove*.091);
`

// Local grading and the passing train belong to the station lighting.
export function backlight(material,cache,locks){
  material.fragmentShader='uniform vec3 rail;\n'+material.fragmentShader
    .replace('(.32+.68*occ)','(.68+.32*occ)')
    .replace('*.52*occ;', '*.52*occ*mix(.061,1.,smoothstep(1.535,1.58,local.y));')
  return lockShadows(material,cache,locks,{minY:.319})
}
