// Plain data, shared by MCP, route checks and the browser. No asset paths in a scene.
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const root='$.world.land', forms=['strand','reef','cape','spine','fjord'];
function bad(path,why){throw Object.assign(new RangeError(path+' '+why),{path})}
function fields(o,keys,path){
  if(!o||typeof o!=='object'||Array.isArray(o))bad(path,'expected an object');
  const required=keys.split(' ');
  for(const key of Object.keys(o))if(!required.includes(key))bad(path+'.'+key,'unknown field');
  for(const key of required)if(!own(o,key))bad(path+'.'+key,'missing field')
}
function number(v,lo,hi,path,integer=false){
  if(!Number.isFinite(v)||v<lo||v>hi||(integer&&!Number.isInteger(v)))
    bad(path,'expected '+(integer?'an integer':'a number')+' in '+lo+'..'+hi)
}
function list(a,lo,hi,path,visit){
  if(!Array.isArray(a)||a.length<lo||a.length>hi)bad(path,'expected '+lo+'..'+hi+' entries');
  for(let i=0;i<a.length;i++)visit(a[i],path+'['+i+']')
}
function point(a,path,limit=22000){list(a,2,2,path,(v,p)=>number(v,-limit,limit,p))}
function color(v,path){if(typeof v!=='string'||!/^#[\da-f]{6}$/i.test(v))bad(path,'expected #rrggbb')}
function clear(at,path,dx=0,dz=0){
  const [x,z]=at;
  if(Math.abs(x)<215+dx&&Math.abs(z)<2020+dz||x>=0&&x<240+dx&&Math.abs(z)<630+dz)
    bad(path,'keep the runway and both approaches clear')
}

export function planLand(land){
  fields(land,'seed snowLine treeLine trees materials colors islands villages beacons roads',root);
  number(land.seed,0,2147483647,root+'.seed',true);
  number(land.snowLine,80,3000,root+'.snowLine');
  number(land.treeLine,0,1300,root+'.treeLine');
  number(land.trees,0,18000,root+'.trees',true);
  fields(land.materials,'moor cliff sand meadow',root+'.materials');
  for(const [key,v] of Object.entries(land.materials))
    if(typeof v!=='string'||!/^[a-z0-9][a-z0-9_-]{0,95}$/.test(v))
      bad(root+'.materials.'+key,'expected a local material id without prefix');
  fields(land.colors,'moor meadow cliff snow sand evergreen roof siding',root+'.colors');
  for(const [key,v] of Object.entries(land.colors)){
    const path=root+'.colors.'+key;
    if(key==='siding')list(v,1,12,path,color);
    else color(v,path)
  }
  let peaks=0,houses=0;
  list(land.islands,0,36,root+'.islands',(row,p)=>{
    fields(row,'shape at size yaw height',p);
    if(!forms.includes(row.shape))bad(p+'.shape','choose '+forms.join(', '));
    point(row.at,p+'.at');
    list(row.size,2,2,p+'.size',(v,k)=>number(v,96,row.shape==='strand'?4000:32000,k));
    number(row.yaw,-360,360,p+'.yaw');
    number(row.height,2,row.shape==='strand'?190:3000,p+'.height');
    if(row.shape!=='strand')peaks++
  });
  list(land.villages,0,12,root+'.villages',(row,p)=>{
    fields(row,'at yaw houses spacing harbor',p);point(row.at,p+'.at',9600);
    number(row.yaw,-360,360,p+'.yaw');
    number(row.houses,1,72,p+'.houses',true);
    number(row.spacing,17,40,p+'.spacing');
    if(typeof row.harbor!=='boolean')bad(p+'.harbor','expected a boolean');
    clear(row.at,p+'.at');
    houses+=row.houses;
    if(houses>420)bad(p+'.houses','combined village budget exceeds 420 houses')
  });
  list(land.beacons,0,10,root+'.beacons',(row,p)=>{
    fields(row,'at height period',p);point(row.at,p+'.at',6000);clear(row.at,p+'.at',20,20);
    number(row.height,6,56,p+'.height');number(row.period,1,20,p+'.period')
  });
  list(land.roads,0,16,root+'.roads',(road,p)=>list(road,2,32,p,(v,k)=>point(v,k,4096)));
  return {assets:[...new Set(Object.values(land.materials).map(id=>'material/'+id))],
    islands:land.islands.length,peaks,villages:land.villages.length,houses,
    trees:land.trees,beacons:land.beacons.length,roads:land.roads.length}
}

export function helpLand(){
  return {
    space:'Metres [x,z] with south +z and east +x. Keep x +/-200 out to z +/-2000 free. Ground Y=8 at the runway.',
    materials:'Bare local IDs from salt_assets for moor, cliff, sand and meadow. Colors are #rrggbb, siding takes 1..12 colors.',
    climate:'Seed 0..2147483647, snowLine 80..3000 m, treeLine 0..1300 m, trees 0..18000.',
    islands:'Up to 36. Choose '+forms.join(', ')+'. Set at, size [full width, full length], yaw in degrees, height in m. Use strand for low islands.',
    villages:'Up to 12. Set at, yaw (degrees from +z towards +x), houses 1..72 (420 total), spacing 17..40 m and harbor boolean. Unsuitable plots stay empty.',
    beacons:'Up to 10. Set at, height 6..56 m and flash period 1..20 s.',
    roads:'Up to 16 local roads of 2..32 points [x,z] within +/-4096 m.'
  }
}
