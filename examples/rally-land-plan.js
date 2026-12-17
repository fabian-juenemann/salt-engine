export const defaultWorld={
  seed:5978,width:8.6,trees:3400,wetness:.12,
  sea:'#1b6675',grass:'#7e934b',markers:'#f6d67a',
  materials:{asphalt:'clean_asphalt',gravel:'rocky_trail',dirt:'rocky_trail_02',grass:'leafy_grass',rock:'mossy_rock',bark:'pine_bark'},
  // Each knot is a checkpoint. The surface applies until the next knot.
  path:[
    [0,10,14,'gravel'],[0,108,16,'gravel'],[33,207,23,'dirt'],[40,313,27,'dirt'],
    [-9,423,25,'gravel'],[-56,542,19,'asphalt'],[-26,645,17,'asphalt'],
    [27,760,19,'asphalt'],[29,873,28,'gravel'],[-31,983,35,'gravel'],
    [-52,1089,34,'dirt'],[-7,1192,27,'dirt'],[43,1315,20,'gravel'],
    [10,1427,15,'gravel'],[-38,1542,13,'asphalt'],[-25,1655,16,'gravel'],
    [18,1780,23,'gravel'],[18,1880,26,'gravel']
  ]
};
function fail(p,msg){throw Object.assign(new RangeError(p+' '+msg),{path:p})}
function scalar(v,a,b,p,whole=false){
  if(!Number.isFinite(v)||v<a||v>b||whole&&!Number.isInteger(v))fail(p,'expected '+(whole?'integer ':'')+a+'..'+b)
}
function shape(v,base,p){
  if(!v||typeof v!=='object'||Array.isArray(v))fail(p,'expected object');
  for(const key of Object.keys(v))if(!Object.hasOwn(base,key))fail(p+'.'+key,'unknown key');
  for(const key of Object.keys(base))if(!Object.hasOwn(v,key))fail(p+'.'+key,'missing key')
}
export function planLand(world){
  const root='scene.world';
  shape(world,defaultWorld,root);
  scalar(world.seed,0,2147483647,root+'.seed',true);scalar(world.width,6,13,root+'.width');
  scalar(world.trees,0,7200,root+'.trees',true);scalar(world.wetness,0,1,root+'.wetness');
  for(const key of ['sea','grass','markers'])if(typeof world[key]!=='string'||!/^#[0-9a-f]{6}$/i.test(world[key]))
    fail(root+'.'+key,'expected #rrggbb');
  shape(world.materials,defaultWorld.materials,root+'.materials');
  for(const [k,id] of Object.entries(world.materials))if(typeof id!=='string'||!/^[a-z0-9][a-z0-9_-]{0,80}$/.test(id))
    fail(root+'.materials.'+k,'use a material id without prefix');
  const path=world.path;
  if(!Array.isArray(path)||path.length<4||path.length>28)fail(root+'.path','expected 4..28 checkpoints');
  let length=0;
  for(let i=0;i<path.length;i++){
    const p=root+'.path['+i+']',v=path[i];
    if(!Array.isArray(v)||v.length!==4)fail(p,'expected [x,z,height,material]');
    scalar(v[0],-400,400,p+'[0]');scalar(v[1],0,2200,p+'[1]');scalar(v[2],8,96,p+'[2]');
    if(!['asphalt','gravel','dirt'].includes(v[3]))fail(p+'[3]','expected asphalt, gravel or dirt');
    if(i<2&&v[0]!==0)fail(p+'[0]','start and second gate must face +Z at x=0');
    if(i===0&&v[1]>20)fail(p+'[1]','first checkpoint must be 0..20 m ahead');
    if(i){
      const a=path[i-1],dz=v[1]-a[1],dx=v[0]-a[0],dy=v[2]-a[2];
      if(dz<75)fail(p+'[1]','gates need at least 75 m separation in +Z');
      if(Math.abs(dx)>dz*.74)fail(p+'[0]','sideways displacement exceeds 74% of forward distance');
      if(Math.abs(dy)>dz*.123)fail(p+'[2]','average grade exceeds 12.3%');
      length+=Math.hypot(dx,dz,dy)
    }
  }
  if(length>2200)fail(root+'.path','checkpoint path exceeds 2200 m');
  return {assets:[...new Set(Object.values(world.materials).map(id=>'material/'+id))],
    counts:{trees:world.trees,gates:path.length,metres:Math.round(length)}}
}
export function helpLand(){
  return {path:'4..28 gates [x,z,height,asphalt | gravel | dirt]. First two x=0, first z=0..20, then +75 m or more per gate. +Z forward. Heights 8..96 m.',
    width:'6..13 m',trees:'0..7200',wetness:'0..1',materials:'Choose bare local catalog IDs for asphalt, gravel, dirt, grass, rock, bark.'}
}

export {routeAt} from '../engine/strip-ground.js';
